import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJson, withAuth } from "@/lib/api/handler";
import {
  createInstance,
  listInstances,
  toPublic,
  getInstanceCredentials,
} from "@/lib/modules/integrations";
import { recordAudit } from "@/lib/audit/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** List every configured integration instance, with credentials redacted. */
export const GET = withAuth({ permission: "integration:read" }, async () => {
  const rows = await listInstances();
  const instances = await Promise.all(
    rows.map(async (row) => toPublic(row, await getInstanceCredentials(row.id))),
  );
  return NextResponse.json({ instances });
});

const createSchema = z.object({
  moduleId: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  config: z.record(z.string(), z.unknown()).default({}),
  credentials: z.record(z.string(), z.unknown()).default({}),
  enabled: z.boolean().optional(),
  pollIntervalSeconds: z.number().int().min(5).max(86400).nullable().optional(),
});

export const POST = withAuth({ permission: "integration:write" }, async (request, ctx) => {
  const input = await parseJson(request, createSchema);
  const row = await createInstance(input);
  await recordAudit({
    userId: ctx.user.id,
    actorEmail: ctx.user.email,
    action: "integration.created",
    targetType: "integration_instance",
    targetId: row.id,
    metadata: { moduleId: row.module_id, name: row.name },
  });
  const creds = await getInstanceCredentials(row.id);
  return NextResponse.json({ instance: toPublic(row, creds) }, { status: 201 });
});
