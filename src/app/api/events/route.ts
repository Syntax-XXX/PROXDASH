import { NextResponse } from "next/server";
import { intParam, listParam, withAuth } from "@/lib/api/handler";
import { readEvents } from "@/lib/events/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Event feed, newest first, with filters used by the Events page. */
export const GET = withAuth({ permission: "dashboard:read" }, async (request) => {
  const url = new URL(request.url);
  const sinceHours = intParam(url, "sinceHours");
  const { rows, total } = await readEvents({
    severities: listParam(url, "severity"),
    categories: listParam(url, "category"),
    integrationInstanceIds: listParam(url, "instance"),
    moduleIds: listParam(url, "module"),
    search: url.searchParams.get("q") ?? undefined,
    since: sinceHours ? new Date(Date.now() - sinceHours * 3600 * 1000) : undefined,
    limit: intParam(url, "limit"),
    offset: intParam(url, "offset"),
  });

  return NextResponse.json({
    total,
    events: rows.map((row) => ({
      id: row.id,
      severity: row.severity,
      category: row.category,
      title: row.title,
      message: row.message,
      scopeId: row.scope_id,
      integrationInstanceId: row.integration_instance_id,
      integrationName: row.integration_name,
      moduleId: row.module_id,
      metadata: row.metadata,
      occurredAt: row.occurred_at.toISOString(),
    })),
  });
});
