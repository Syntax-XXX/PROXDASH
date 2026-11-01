import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api/handler";
import { testChannel } from "@/lib/alerts/notifications";
import { recordAudit } from "@/lib/audit/log";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** Deliver a test notification through the saved channel configuration. */
export const POST = withAuth<[Params]>(
  { permission: "settings:write" },
  async (_r, ctx, { params }) => {
    const { id } = await params;
    const result = await testChannel(id);
    await recordAudit({
      userId: ctx.user.id,
      actorEmail: ctx.user.email,
      action: "notification_channel.tested",
      targetType: "notification_channel",
      targetId: id,
      metadata: { ok: result.ok },
    });
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  },
);
