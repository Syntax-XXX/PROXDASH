import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, parseJson, withAuth } from "@/lib/api/handler";
import { PASSWORD_MIN_LENGTH } from "@/lib/auth/password";
import { loginThrottle } from "@/lib/auth/login-throttle";
import { createSession, requestMeta } from "@/lib/auth/session";
import { changeOwnPassword } from "@/lib/auth/users";
import { recordAudit } from "@/lib/audit/log";

export const runtime = "nodejs";

const schema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(PASSWORD_MIN_LENGTH).max(200),
});

/** Change the own password. All other sessions end; this browser gets a new one. */
export const POST = withAuth({}, async (request, ctx) => {
  const input = await parseJson(request, schema);
  // A stolen session must not be usable to guess the password either.
  const permit = await loginThrottle().acquire(`account:${ctx.user.id}`);
  if (!permit.ok) return tooManyAttempts(permit.retryAfterSeconds);
  let changed = false;
  try {
    changed = await changeOwnPassword(ctx.user.id, input.currentPassword, input.newPassword);
  } finally {
    permit.done(changed);
  }
  await recordAudit({
    userId: ctx.user.id,
    actorEmail: ctx.user.email,
    action: changed ? "account.password_changed" : "account.password_change_failed",
    targetType: "user",
    targetId: ctx.user.id,
  });
  if (!changed) {
    return jsonError("Validation failed.", 422, {
      fieldErrors: { currentPassword: "The current password is wrong." },
    });
  }
  await createSession(ctx.user.id, await requestMeta());
  return NextResponse.json({ ok: true });
});

function tooManyAttempts(retryAfterSeconds: number): NextResponse {
  const response = jsonError("Too many attempts. Try again shortly.", 429);
  response.headers.set("Retry-After", String(retryAfterSeconds));
  return response;
}
