import { NextResponse } from "next/server";
import { intParam, listParam, withAuth } from "@/lib/api/handler";
import { readSnapshots } from "@/lib/metrics/store";
import { isTimeRangeId, type TimeRangeId } from "@/lib/metrics/ranges";
import type { ResourceKind } from "@/lib/modules/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Resource inventory.
 *
 * Returns the latest normalized state of every monitored object, filtered by
 * kind, module, or instance. This is what the node, VM, container, and storage
 * pages render.
 */
export const GET = withAuth({ permission: "dashboard:read" }, async (request) => {
  const url = new URL(request.url);
  const kinds = listParam(url, "kind") as ResourceKind[] | undefined;
  const { rows, total } = await readSnapshots({
    kinds,
    moduleIds: listParam(url, "module"),
    integrationInstanceIds: listParam(url, "instance"),
    scopeIds: listParam(url, "scope"),
    search: url.searchParams.get("q") ?? undefined,
    limit: intParam(url, "limit"),
    offset: intParam(url, "offset"),
  });

  const range = url.searchParams.get("range");
  const resolvedRange: TimeRangeId = isTimeRangeId(range) ? range : "6h";
  void resolvedRange;

  return NextResponse.json({
    total,
    resources: rows.map((row) => ({
      id: row.id,
      integrationInstanceId: row.integration_instance_id,
      integrationName: row.integration_name,
      moduleId: row.module_id,
      kind: row.kind,
      scopeId: row.scope_id,
      name: row.name,
      parentScopeId: row.parent_scope_id,
      status: row.status,
      metrics: row.metrics,
      attributes: row.attributes,
      details: row.details,
      updatedAt: row.updated_at.toISOString(),
    })),
  });
});
