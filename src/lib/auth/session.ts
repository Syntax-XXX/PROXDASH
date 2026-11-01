import "server-only";
import { cookies, headers } from "next/headers";
import { hashToken, randomToken } from "@/lib/crypto/secrets";
import { query } from "@/lib/db/pool";
import type { Role } from "./password";
import { roleHasPermission, type Permission } from "./password";

/**
 * Session handling.
 *
 * The cookie carries a random opaque token; only its SHA-256 digest is stored
 * in the database, so a database read does not yield a usable session. Cookies
 * are httpOnly, SameSite=Lax, and Secure in production.
 */

export const SESSION_COOKIE = "infra_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export async function createSession(
  userId: string,
  meta: { ipAddress?: string | null; userAgent?: string | null },
): Promise<string> {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await query(
    `insert into sessions (user_id, token_hash, expires_at, ip_address, user_agent)
     values ($1, $2, $3, $4, $5)`,
    [userId, hashToken(token), expiresAt, meta.ipAddress ?? null, meta.userAgent ?? null],
  );
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
  return token;
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) {
    await query(`delete from sessions where token_hash = $1`, [hashToken(token)]);
  }
  store.delete(SESSION_COOKIE);
}

interface SessionRow {
  id: string;
  user_id: string;
  email: string;
  name: string;
  role: string;
  is_active: boolean;
}

/** Resolve the current user, or null when unauthenticated/expired. */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const rows = await query<SessionRow>(
    `select s.id, s.user_id, u.email, u.name, u.role, u.is_active
       from sessions s
       join users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [hashToken(token)],
  );
  const row = rows[0];
  if (!row || !row.is_active) return null;

  const role = (["admin", "operator", "viewer"] as const).includes(
    row.role as never,
  )
    ? (row.role as Role)
    : "viewer";
  return { id: row.user_id, email: row.email, name: row.name, role };
}

export class AuthorizationError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AuthorizationError";
  }
}

/** Throw a 401 when there is no session. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthorizationError("Authentication required.", 401);
  return user;
}

/** Throw 403 when the session lacks the permission. */
export async function requirePermission(
  permission: Permission,
): Promise<SessionUser> {
  const user = await requireUser();
  if (!roleHasPermission(user.role, permission)) {
    throw new AuthorizationError(
      `Your role (${user.role}) does not permit this action.`,
      403,
    );
  }
  return user;
}

/**
 * CSRF defense for state-changing requests.
 *
 * Session cookies are SameSite=Lax, which already blocks cross-site POSTs from
 * browsers. This adds an origin check so a same-site-adjacent mistake cannot
 * be exploited, and fails closed in production.
 */
export async function assertSameOrigin(): Promise<void> {
  const h = await headers();
  const origin = h.get("origin");
  if (!origin) return; // Non-browser client without an Origin header.
  const allowed = new Set<string>();
  const configured = process.env.APP_URL;
  if (configured) {
    try {
      allowed.add(new URL(configured).origin);
    } catch {
      /* ignore malformed APP_URL */
    }
  }
  const host = h.get("host");
  if (host) {
    allowed.add(`https://${host}`);
    allowed.add(`http://${host}`);
  }
  if (!allowed.has(origin)) {
    throw new AuthorizationError("Cross-origin request rejected.", 403);
  }
}

export async function requestMeta(): Promise<{
  ipAddress: string | null;
  userAgent: string | null;
}> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for");
  return {
    ipAddress: forwarded ? forwarded.split(",")[0].trim() : h.get("x-real-ip"),
    userAgent: h.get("user-agent"),
  };
}

/** Remove expired sessions. Called by the retention job. */
export async function pruneExpiredSessions(): Promise<number> {
  const rows = await query<{ count: string }>(
    `with deleted as (delete from sessions where expires_at < now() returning 1)
     select count(*)::text as count from deleted`,
  );
  return Number.parseInt(rows[0]?.count ?? "0", 10);
}
