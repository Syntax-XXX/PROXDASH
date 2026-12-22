import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJson, withAuth } from "@/lib/api/handler";
import {
  createChannel,
  listChannels,
  NOTIFICATION_PROVIDERS,
} from "@/lib/alerts/notifications";
import { roleHasPermission } from "@/lib/auth/password";
import { recordAudit } from "@/lib/audit/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Channels plus the provider catalog the form is built from. */
export const GET = withAuth({ permission: "settings:read" }, async (_r, ctx) => {
  // An ntfy topic or a webhook address works like a password: whoever knows it
  // can send to it. Read-only accounts see the channel, but not its address.
  const mayEdit = roleHasPermission(ctx.user.role, "settings:write");
  const channels = await listChannels();
  return NextResponse.json({
    channels: channels.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      enabled: c.enabled,
      config: mayEdit ? c.config : {},
      minSeverity: c.min_severity,
      credentialsSet: c.credentialsSet,
      lastDeliveryAt: c.last_delivery_at?.toISOString() ?? null,
      lastDeliveryError: c.last_delivery_error,
    })),
    providers: NOTIFICATION_PROVIDERS.map((p) => ({
      type: p.type,
      name: p.name,
      description: p.description,
      icon: p.icon,
      configFields: p.configFields,
      credentialFields: p.credentialFields,
    })),
  });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  type: z.string().min(1).max(32),
  config: z.record(z.string(), z.unknown()).default({}),
  credentials: z.record(z.string(), z.unknown()).default({}),
  minSeverity: z.enum(["info", "warning", "error", "critical"]).optional(),
  enabled: z.boolean().optional(),
});

export const POST = withAuth({ permission: "settings:write" }, async (request, ctx) => {
  const input = await parseJson(request, createSchema);
  if (!NOTIFICATION_PROVIDERS.some((p) => p.type === input.type)) {
    return NextResponse.json({ error: "Unknown notification provider." }, { status: 422 });
  }
  const channel = await createChannel(input);
  await recordAudit({
    userId: ctx.user.id,
    actorEmail: ctx.user.email,
    action: "notification_channel.created",
    targetType: "notification_channel",
    targetId: channel.id,
    metadata: { type: channel.type, name: channel.name },
  });
  return NextResponse.json(
    { channel: { id: channel.id, name: channel.name, type: channel.type } },
    { status: 201 },
  );
});
