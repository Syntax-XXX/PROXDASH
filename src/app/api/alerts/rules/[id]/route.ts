import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJson, withAuth } from "@/lib/api/handler";
import { deleteRule, updateRule } from "@/lib/alerts/engine";
import { recordAudit } from "@/lib/audit/log";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  enabled: z.boolean().optional(),
  integrationInstanceId: z.string().uuid().nullable().optional(),
  kind: z.enum(["metric", "status"]).optional(),
  targetKind: z.enum(["node", "vm", "container", "storage", "integration"]).optional(),
  metric: z.string().max(64).nullable().optional(),
  comparator: z.enum(["gt", "gte", "lt", "lte", "eq", "neq"]).optional(),
  threshold: z.number().nullable().optional(),
  forSeconds: z.number().int().min(0).max(86400).optional(),
  severity: z.enum(["info", "warning", "error", "critical"]).optional(),
  scopeFilter: z.record(z.string(), z.unknown()).optional(),
});

export const PATCH = withAuth<[Params]>(
  { permission: "settings:write" },
  async (request, ctx, { params }) => {
    const { id } = await params;
    const input = await parseJson(request, patchSchema);
    await updateRule(id, input);
    await recordAudit({
      userId: ctx.user.id,
      actorEmail: ctx.user.email,
      action: "alert_rule.updated",
      targetType: "alert_rule",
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
    await deleteRule(id);
    await recordAudit({
      userId: ctx.user.id,
      actorEmail: ctx.user.email,
      action: "alert_rule.deleted",
      targetType: "alert_rule",
      targetId: id,
    });
    return NextResponse.json({ ok: true });
  },
);
