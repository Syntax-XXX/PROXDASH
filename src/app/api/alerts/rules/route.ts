import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJson, withAuth } from "@/lib/api/handler";
import { createRule, listRules } from "@/lib/alerts/engine";
import { recordAudit } from "@/lib/audit/log";
import { metricCatalog } from "@/lib/metrics/catalog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withAuth({ permission: "dashboard:read" }, async () => {
  const rules = await listRules();
  return NextResponse.json({
    rules: rules.map((r) => ({
      id: r.id,
      name: r.name,
      enabled: r.enabled,
      integrationInstanceId: r.integration_instance_id,
      kind: r.kind,
      targetKind: r.target_kind,
      metric: r.metric,
      comparator: r.comparator,
      threshold: r.threshold,
      forSeconds: r.for_seconds,
      severity: r.severity,
      scopeFilter: r.scope_filter,
      createdAt: r.created_at.toISOString(),
    })),
    // The catalog lets the rule editor offer only metrics that actually exist.
    catalog: metricCatalog().map((m) => ({
      name: m.name,
      label: m.label,
      unit: m.unit,
      kinds: m.kinds ?? [],
      category: m.category,
      description: m.description,
      suggestedThresholds: m.suggestedThresholds ?? null,
    })),
  });
});

const ruleSchema = z.object({
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean().optional(),
  integrationInstanceId: z.string().uuid().nullable().optional(),
  kind: z.enum(["metric", "status"]),
  targetKind: z.enum(["node", "vm", "container", "storage", "integration"]),
  metric: z.string().max(64).nullable().optional(),
  comparator: z.enum(["gt", "gte", "lt", "lte", "eq", "neq"]).optional(),
  threshold: z.number().nullable().optional(),
  forSeconds: z.number().int().min(0).max(86400).optional(),
  severity: z.enum(["info", "warning", "error", "critical"]).optional(),
  scopeFilter: z.record(z.string(), z.unknown()).optional(),
});

export const POST = withAuth({ permission: "settings:write" }, async (request, ctx) => {
  const input = await parseJson(request, ruleSchema);
  // A metric rule without a metric or threshold could never fire.
  if (input.kind === "metric" && (!input.metric || input.threshold === null || input.threshold === undefined)) {
    return NextResponse.json(
      { error: "Metric rules require both a metric and a threshold.", fieldErrors: { metric: "Required for metric rules." } },
      { status: 422 },
    );
  }
  const rule = await createRule(input);
  await recordAudit({
    userId: ctx.user.id,
    actorEmail: ctx.user.email,
    action: "alert_rule.created",
    targetType: "alert_rule",
    targetId: rule.id,
    metadata: { name: rule.name, kind: rule.kind },
  });
  return NextResponse.json({ rule }, { status: 201 });
});
