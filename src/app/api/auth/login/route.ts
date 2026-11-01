import { NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db/pool";
import { verifyPassword } from "@/lib/auth/password";
import { createSession, requestMeta, SESSION_COOKIE } from "@/lib/auth/session";
import { recordAudit } from "@/lib/audit/log";
import { ensureBootstrapped } from "@/lib/bootstrap";
import { toErrorResponse } from "@/lib/api/handler";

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
 */
export async function POST(request: Request) {
  try {
    await ensureBootstrapped();
    const body = schema.safeParse(await request.json().catch(() => null));
    if (!body.success) {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }
    const { email, password } = body.data;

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
    const meta = await requestMeta();

    // Always run a verification to keep the response time consistent.
    const valid = user
      ? await verifyPassword(password, user.password_hash)
      : await verifyPassword(password, "scrypt$16384$8$1$AAAA$AAAA");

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

    await createSession(user.id, meta);
    await query(`update users set last_login_at = now() where id = $1`, [user.id]);
    await recordAudit({
      userId: user.id,
      actorEmail: user.email,
      action: "auth.login.succeeded",
      ipAddress: meta.ipAddress,
    });

    return NextResponse.json({
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

/** Exposed so the login page can check whether it should redirect. */
export async function GET() {
  return NextResponse.json({ cookieName: SESSION_COOKIE });
}
