import { NextResponse } from "next/server";
import { listParam, withAuth } from "@/lib/api/handler";
import { readSeries } from "@/lib/metrics/store";
import { isTimeRangeId, type TimeRangeId } from "@/lib/metrics/ranges";
import { getModule } from "@/lib/modules/registry";
import {
  buildProviderContext,
  getInstance,
  NotFoundError,
} from "@/lib/modules/integrations";
import type { ResourceKind } from "@/lib/modules/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Historical series.
 *
 * Two sources, in order of preference:
 *
 *  1. The integration's own upstream history (`fetchHistory`), which for
 *     Proxmox means the cluster's RRD data. This is authoritative and survives
 *     a restart of this application.
 *  2. This application's own stored samples, which is what every module
 *     produces regardless of whether the upstream keeps history.
 *
 * `source=auto` tries the integration first and falls back, so a chart is
 * populated on a fresh install as soon as the first samples land.
 */
export const GET = withAuth({ permission: "dashboard:read" }, async (request) => {
  const url = new URL(request.url);
  const metric = url.searchParams.get("metric");
  const scopeId = url.searchParams.get("scope");
  const kind = (url.searchParams.get("kind") ?? "node") as ResourceKind;
  const rangeParam = url.searchParams.get("range");
  const range: TimeRangeId = isTimeRangeId(rangeParam) ? rangeParam : "6h";
  const instanceId = url.searchParams.get("instance");
  const source = url.searchParams.get("source") ?? "auto";

  if (!metric) {
    return NextResponse.json({ error: "A metric name is required." }, { status: 400 });
  }

  const timeRange = (() => {
    const seconds = { "15m": 900, "1h": 3600, "6h": 21600, "24h": 86400, "7d": 604800, "30d": 2592000 }[range];
    return { from: new Date(Date.now() - seconds * 1000), to: new Date() };
  })();

  // Attempt upstream history for a specific resource.
  if ((source === "auto" || source === "upstream") && instanceId && scopeId) {
    const instance = await getInstance(instanceId);
    if (!instance) throw new NotFoundError("Integration not found.");
    const mod = getModule(instance.module_id);
    if (mod?.fetchHistory) {
      try {
        const ctx = await buildProviderContext(instance);
        const series = await mod.fetchHistory(ctx, {
          resourceKind: kind,
          scopeId,
          metrics: [metric],
          from: timeRange.from,
          to: timeRange.to,
          maxPoints: 600,
        });
        const found = series.find((s) => s.metric === metric);
        if (found && found.points.length > 0) {
          return NextResponse.json({
            source: "upstream",
            metric,
            unit: found.unit ?? null,
            points: found.points,
          });
        }
      } catch (err) {
        // Fall through to stored samples; a history failure is not fatal.
        console.warn(
          `[api] upstream history unavailable for ${instance.module_id}:`,
          err instanceof Error ? err.message : err,
        );
      }
    }
    if (source === "upstream") {
      return NextResponse.json({ source: "upstream", metric, points: [] });
    }
  }

  // Stored samples, optionally restricted to the requested resources.
  const series = await readSeries({
    metric,
    range,
    kind,
    scopeId: scopeId ?? undefined,
    integrationInstanceIds: listParam(url, "instances"),
    integrationInstanceId: instanceId ?? undefined,
  });

  const points = series
    .flatMap((s) => s.points)
    .sort((a, b) => a.t - b.t);

  return NextResponse.json({
    source: "stored",
    metric,
    points,
    series: series.map((s) => ({
      scopeId: s.scopeId,
      integrationInstanceId: s.integrationInstanceId,
      latest: s.latest,
      min: s.min,
      max: s.max,
      avg: s.avg,
      points: s.points,
    })),
  });
});
