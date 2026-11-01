import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJson, withAuth } from "@/lib/api/handler";
import { deleteChannel, updateChannel } from "@/lib/alerts/notifications";
import { recordAudit } from "@/lib/audit/log";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  minSeverity: z.enum(["info", "warning", "error", "critical"]).optional(),
  enabled: z.boolean().optional(),
});

export const PATCH = withAuth<[Params]>(
  { permission: "settings:write" },
  async (request, ctx, { params }) => {
    const { id } = await params;
    const input = await parseJson(request, patchSchema);
    await updateChannel(id, input);
    await recordAudit({
      userId: ctx.user.id,
      actorEmail: ctx.user.email,
      action: "notification_channel.updated",
      targetType: "notification_channel",
      targetId: id,
      metadata: { fields: Object.keys(input) },
    });
    return NextResponse.json({ ok: true });
  },
);

export const DELETE = withAuth<[Params]>(
  { permission: "settings:write" },
  async (_r, ctx, { params }) => {
    const { id } = await params;
    await deleteChannel(id);
    await recordAudit({
      userId: ctx.user.id,
      actorEmail: ctx.user.email,
      action: "notification_channel.deleted",
      targetType: "notification_channel",
      targetId: id,
    });
    return NextResponse.json({ ok: true });
  },
);
