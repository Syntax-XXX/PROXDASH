import { NextResponse } from "next/server";
import { listParam, withAuth } from "@/lib/api/handler";
import { alertCounts, listAlerts } from "@/lib/alerts/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withAuth({ permission: "dashboard:read" }, async (request) => {
  const url = new URL(request.url);
  const status = url.searchParams.get("status");
  const [alerts, counts] = await Promise.all([
    listAlerts({
      status: status === "firing" || status === "resolved" ? status : undefined,
      severities: listParam(url, "severity"),
    }),
    alertCounts(),
  ]);

  return NextResponse.json({
    counts,
    alerts: alerts.map((a) => ({
      id: a.id,
      ruleId: a.rule_id,
      ruleName: a.rule_name,
      integrationInstanceId: a.integration_instance_id,
      integrationName: a.integration_name,
      status: a.status,
      severity: a.severity,
      title: a.title,
      message: a.message,
      targetKind: a.target_kind,
      scopeId: a.scope_id,
      value: a.value,
      threshold: a.threshold,
      startedAt: a.started_at.toISOString(),
      lastSeenAt: a.last_seen_at.toISOString(),
      resolvedAt: a.resolved_at?.toISOString() ?? null,
    })),
  });
});
