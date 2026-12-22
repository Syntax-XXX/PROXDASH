import "server-only";
import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";
import {
  AuthorizationError,
  assertSameOrigin,
  requirePermission,
  requireUser,
  type SessionUser,
} from "@/lib/auth/session";
import type { Permission } from "@/lib/auth/password";
import { NotFoundError, ValidationError } from "@/lib/modules/integrations";
import { ensureBootstrapped } from "@/lib/bootstrap";

/**
 * Route handler helpers.
 *
 * Every API route funnels through `withAuth`, which resolves the session,
 * enforces a permission, checks the request origin for mutations, and maps
 * known errors onto HTTP responses. Error bodies never include a stack trace
 * or a credential.
 */

export interface ApiContext {
  user: SessionUser;
}

export interface RouteOptions {
  /** Permission required to proceed. Omit for any authenticated user. */
  permission?: Permission;
  /** Verify the Origin header. Enabled for mutations by default. */
  checkOrigin?: boolean;
}

export function jsonError(
  message: string,
  status: number,
  extra?: Record<string, unknown>,
): NextResponse {
  return NextResponse.json({ error: message, ...extra }, { status });
}

/** Map a thrown error onto a safe HTTP response. */
export function toErrorResponse(err: unknown): NextResponse {
  if (err instanceof AuthorizationError) {
    return jsonError(err.message, err.status);
  }
  if (err instanceof ValidationError) {
    return jsonError("Validation failed.", 422, { fieldErrors: err.errors });
  }
  if (err instanceof NotFoundError) {
    return jsonError(err.message, 404);
  }
  if (err instanceof ZodError) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of err.issues) {
      const key = issue.path.join(".") || "_";
      fieldErrors[key] ??= issue.message;
    }
    return jsonError("Validation failed.", 422, { fieldErrors });
  }
  const code = err instanceof Error ? (err as { code?: unknown }).code : undefined;
  // PostgreSQL rejected the text form of a value, in practice a malformed uuid.
  if (code === "22P02") return jsonError("Invalid identifier.", 400);
  // A NUL character, which no text column can hold.
  if (code === "22021" || code === "22P05") return jsonError("Invalid characters.", 400);
  // The object a request refers to does not exist (any more).
  if (code === "23503") return jsonError("The referenced object does not exist.", 422);
  const message = err instanceof Error ? err.message : "Unexpected error";
  // Log the detail server-side; return a generic message to the client.
  console.error("[api] unhandled error:", message);
  return jsonError("An unexpected error occurred.", 500);
}

type Handler<Args extends unknown[]> = (
  request: Request,
  context: ApiContext,
  ...args: Args
) => Promise<NextResponse> | NextResponse;

/**
 * Wrap a handler with authentication, authorization, origin checking, and
 * error mapping.
 */
export function withAuth<Args extends unknown[]>(
  options: RouteOptions,
  handler: Handler<Args>,
) {
  return async (request: Request, ...args: Args): Promise<NextResponse> => {
    try {
      await ensureBootstrapped();
      const user = options.permission
        ? await requirePermission(options.permission)
        : await requireUser();
      const mutating = !["GET", "HEAD", "OPTIONS"].includes(request.method);
      if (options.checkOrigin ?? mutating) {
        await assertSameOrigin();
      }
      return await handler(request, { user }, ...args);
    } catch (err) {
      return toErrorResponse(err);
    }
  };
}

/** Larger than any legitimate request; a dashboard layout is a few kilobytes. */
const MAX_BODY_BYTES = 512 * 1024;

/** Read a JSON body without buffering more than `MAX_BODY_BYTES`; null if invalid. */
export async function readJson(request: Request): Promise<unknown> {
  if (!request.body) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new AuthorizationError("Request body is too large.", 413);
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

/** Parse and validate a JSON body. */
export async function parseJson<T>(
  request: Request,
  schema: ZodType<T>,
): Promise<T> {
  const raw = await readJson(request);
  if (raw === null) throw new ValidationError({ _: "Request body must be valid JSON." });
  return schema.parse(raw);
}

/** Read a query parameter as a comma-separated list. */
export function listParam(url: URL, name: string): string[] | undefined {
  const value = url.searchParams.get(name);
  if (!value) return undefined;
  const parts = value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : undefined;
}

export function intParam(url: URL, name: string): number | undefined {
  const value = url.searchParams.get(name);
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  // Every parameter is a count or an age; PostgreSQL rejects negative ones.
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), 1_000_000) : undefined;
}
