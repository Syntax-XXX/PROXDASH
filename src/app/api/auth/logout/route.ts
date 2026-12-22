import { NextResponse } from "next/server";
import { assertSameOrigin, destroySession, getCurrentUser, requestMeta } from "@/lib/auth/session";
import { recordAudit } from "@/lib/audit/log";
import { toErrorResponse } from "@/lib/api/handler";

export const runtime = "nodejs";

export async function POST() {
  try {
    await assertSameOrigin();
    const user = await getCurrentUser();
    const meta = await requestMeta();
    await destroySession();
    if (user) {
      await recordAudit({
        userId: user.id,
        actorEmail: user.email,
        action: "auth.logout",
        ipAddress: meta.ipAddress,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
