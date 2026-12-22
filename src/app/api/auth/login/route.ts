import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db/pool";
import { DUMMY_HASH, hashPassword, needsRehash, verifyPassword } from "@/lib/auth/password";
import { loginThrottle } from "@/lib/auth/login-throttle";
import { assertSameOrigin, createSession, requestMeta, SESSION_COOKIE } from "@/lib/auth/session";
import { recordAudit } from "@/lib/audit/log";
import { ensureBootstrapped } from "@/lib/bootstrap";
import { jsonError, readJson, toErrorResponse } from "@/lib/api/handler";
import { rateLimitBucket } from "@/lib/net/client-ip";

export const runtime = "nodejs";

const schema = z.object({
  email: z.string().trim().min(3).max(320),
  password: z.string().min(1).max(200),
});

/**
 * Sign in.
 *
 * The response is intentionally identical for an unknown account and a wrong
 * password, so the endpoint cannot be used to enumerate users.
 * Repeated failures slow further attempts down; see `login-throttle.ts`.
 */
export async function POST(request: Request) {
  try {
    await assertSameOrigin();
    await ensureBootstrapped();
    const body = schema.safeParse(await readJson(request));
    if (!body.success) {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }
    const { email, password } = body.data;
    const meta = await requestMeta();
    const permit = await loginThrottle().acquire(rateLimitBucket(meta.ipAddress));
    if (!permit.ok) {
      const response = jsonError("Too many sign-in attempts. Try again shortly.", 429);
      response.headers.set("Retry-After", String(permit.retryAfterSeconds));
      return response;
    }

    let succeeded = false;
    try {
      const rows = await query<{
        id: string;
        email: string;
        name: string;
        role: string;
        password_hash: string;
        is_active: boolean;
      }>(
        `select id, email, name, role, password_hash, is_active
           from users where lower(email) = lower($1)`,
        [email],
      );
      const user = rows[0];

      // Always run a verification to keep the response time consistent.
      const valid = await verifyPassword(
        password,
        user?.password_hash ?? DUMMY_HASH,
        permit.failures,
      );

      if (!user || !valid || !user.is_active) {
        await recordAudit({
          userId: user?.id ?? null,
          actorEmail: email,
          action: "auth.login.failed",
          metadata: { reason: !user ? "unknown_user" : !valid ? "bad_password" : "inactive" },
          ipAddress: meta.ipAddress,
        });
        return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
      }

      succeeded = true;
      await createSession(user.id, meta);
      await query(
        `update users set last_login_at = now(), password_hash = coalesce($2, password_hash)
          where id = $1`,
        [user.id, needsRehash(user.password_hash) ? await hashPassword(password) : null],
      );
      await recordAudit({
        userId: user.id,
        actorEmail: user.email,
        action: "auth.login.succeeded",
        ipAddress: meta.ipAddress,
      });

      return NextResponse.json({
        user: { id: user.id, email: user.email, name: user.name, role: user.role },
      });
    } finally {
      permit.done(succeeded);
    }
  } catch (err) {
    return toErrorResponse(err);
  }
}

/** Exposed so the login page can check whether it should redirect. */
export async function GET() {
  return NextResponse.json({ cookieName: SESSION_COOKIE });
}
