import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJson, withAuth } from "@/lib/api/handler";
import {
  deleteInstance,
  getInstance,
  getInstanceCredentials,
  toPublic,
  updateInstance,
  NotFoundError,
} from "@/lib/modules/integrations";
import { getModule } from "@/lib/modules/registry";
import { recordAudit } from "@/lib/audit/log";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

export const GET = withAuth<[Params]>({ permission: "integration:read" }, async (_r, _ctx, { params }) => {
  const { id } = await params;
  const row = await getInstance(id);
  if (!row) throw new NotFoundError("Integration not found.");
  return NextResponse.json({ instance: toPublic(row, await getInstanceCredentials(id)) });
});

const patchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  enabled: z.boolean().optional(),
  pollIntervalSeconds: z.number().int().min(5).max(86400).nullable().optional(),
});

export const PATCH = withAuth<[Params]>(
  { permission: "integration:write" },
  async (request, ctx, { params }) => {
    const { id } = await params;
    const input = await parseJson(request, patchSchema);
    const row = await updateInstance(id, input);
    await recordAudit({
      userId: ctx.user.id,
      actorEmail: ctx.user.email,
      action: "integration.updated",
      targetType: "integration_instance",
      targetId: id,
      metadata: { fields: Object.keys(input) },
    });
    return NextResponse.json({ instance: toPublic(row, await getInstanceCredentials(id)) });
  },
);

export const DELETE = withAuth<[Params]>(
  { permission: "integration:write" },
  async (_r, ctx, { params }) => {
    const { id } = await params;
    const row = await getInstance(id);
    if (!row) throw new NotFoundError("Integration not found.");
    await deleteInstance(id);
    // Let the owning module release any cached state for this instance.
    getModule(row.module_id)?.onInstanceRemoved?.(id);
    await recordAudit({
      userId: ctx.user.id,
      actorEmail: ctx.user.email,
      action: "integration.deleted",
      targetType: "integration_instance",
      targetId: id,
      metadata: { moduleId: row.module_id, name: row.name },
    });
    return NextResponse.json({ ok: true });
  },
);
