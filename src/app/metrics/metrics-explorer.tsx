"use client";

import * as React from "react";
import { LineChart as LineChartIcon } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/progress";
import { TimeSeriesChart, type ChartPoint } from "@/components/charts/time-series-chart";
import { useApi, useLiveRefresh } from "@/lib/hooks/use-api";
import { TIME_RANGES, type TimeRangeId } from "@/lib/metrics/ranges";
import { metricCatalog, metricMeta } from "@/lib/metrics/catalog";
import { formatMetric } from "@/lib/utils/format";

/**
 * Historical metrics explorer.
 *
 * Pick a metric, a resource kind, and a time range to see aggregated history.
 * Data comes from the stored samples, so a chart is populated for every module
 * regardless of whether its upstream API keeps its own history.
 */

interface SeriesPayload {
  source: string;
  metric: string;
  points: Array<{ t: number; v: number }>;
  series?: Array<{
    scopeId: string;
    points: Array<{ t: number; v: number }>;
    latest: number | null;
    min: number | null;
    max: number | null;
    avg: number | null;
  }>;
}

/**
 * The metric picker is derived from the catalog rather than a hand-written
 * list, so a metric added to the catalog appears here without a second edit.
 * The previous hard-coded list drifted: `response_latency` was in the catalog
 * and the alert editor but silently missing from this picker.
 */
const METRIC_CATEGORY_LABELS: Record<string, string> = {
  compute: "Compute",
  memory: "Memory",
  storage: "Storage",
  network: "Network",
  lifecycle: "Lifecycle",
  thermal: "Thermal",
};

const METRIC_GROUPS: Array<{ category: string; options: Array<{ name: string; label: string }> }> =
  (() => {
    const byCategory = new Map<string, Array<{ name: string; label: string }>>();
    for (const meta of metricCatalog()) {
      const category = meta.category ?? "other";
      const list = byCategory.get(category) ?? [];
      list.push({ name: meta.name, label: meta.label });
      byCategory.set(category, list);
    }
    return [...byCategory.entries()].map(([category, options]) => ({
      category,
      options,
    }));
  })();

const KIND_OPTIONS = [
  { value: "node", label: "Nodes" },
  { value: "vm", label: "Virtual machines" },
  { value: "container", label: "Containers" },
  { value: "storage", label: "Storage" },
];

export function MetricsExplorer({
  instances,
  unsupportedByModule,
  initialMetric,
  initialKind,
  initialInstance,
}: {
  instances: Array<{ id: string; name: string }>;
  /** Normalized metrics each module can never report, keyed by module id. */
  unsupportedByModule: Record<string, string[]>;
  initialMetric?: string;
  initialKind?: string;
  initialInstance?: string;
}) {
  const [metric, setMetric] = React.useState(initialMetric ?? "cpu");
  const [kind, setKind] = React.useState(initialKind ?? "node");
  const [range, setRange] = React.useState<TimeRangeId>("6h");
  const [instance, setInstance] = React.useState(initialInstance ?? "all");
  const [compare, setCompare] = React.useState(true);

  const url = React.useMemo(() => {
    const params = new URLSearchParams({ metric, kind, range, source: "stored" });
    if (instance !== "all") params.set("instance", instance);
    return `/api/metrics/series?${params.toString()}`;
  }, [metric, kind, range, instance]);

  const { data, loading, error, refresh } = useApi<SeriesPayload>(url);
  useLiveRefresh(refresh, { fallbackIntervalMs: 60_000 });

  const meta = metricMeta(metric);

  /**
   * Every enabled module declares that it can never supply this metric. In that
   * case an empty chart is expected, not a gap in collection, and the empty
   * state says so rather than implying samples are still arriving.
   */
  const unsupportedEverywhere =
    Object.keys(unsupportedByModule).length > 0 &&
    Object.values(unsupportedByModule).every((metrics) => metrics.includes(metric));

  const chart = React.useMemo(() => {
    if (!data) return { data: [] as ChartPoint[], keys: [] as Array<{ key: string; label: string }> };
    const useSeries = compare && data.series && data.series.length > 1;
    if (!useSeries) {
      return {
        data: data.points.map((p) => ({ t: p.t, value: p.v })) as ChartPoint[],
        keys: [{ key: "value", label: meta.label }],
      };
    }
    const byTime = new Map<number, ChartPoint>();
    const keys: Array<{ key: string; label: string }> = [];
    for (const series of data.series!.slice(0, 8)) {
      const key = `s_${series.scopeId.replace(/[^a-zA-Z0-9]/g, "_")}`;
      keys.push({ key, label: series.scopeId });
      for (const point of series.points) {
        let row = byTime.get(point.t);
        if (!row) {
          row = { t: point.t };
          byTime.set(point.t, row);
        }
        row[key] = point.v;
      }
    }
    return { data: [...byTime.values()].sort((a, b) => a.t - b.t), keys };
  }, [data, compare, meta.label]);

  const stats = React.useMemo(() => {
    const points = data?.points ?? [];
    if (points.length === 0) return null;
    const values = points.map((p) => p.v);
    return {
      min: Math.min(...values),
      max: Math.max(...values),
      avg: values.reduce((a, b) => a + b, 0) / values.length,
      latest: values[values.length - 1],
      count: points.length,
    };
  }, [data]);

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center gap-2 p-3">
        <Select
          value={metric}
          onChange={(e) => setMetric(e.target.value)}
          aria-label="Metric"
          className="w-44"
        >
          {METRIC_GROUPS.map((group) => (
            <optgroup
              key={group.category}
              label={METRIC_CATEGORY_LABELS[group.category] ?? group.category}
            >
              {group.options.map((option) => (
                <option key={option.name} value={option.name}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>

        <Select
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          aria-label="Resource kind"
          className="w-40"
        >
          {KIND_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>

        {instances.length > 1 && (
          <Select
            value={instance}
            onChange={(e) => setInstance(e.target.value)}
            aria-label="Integration"
            className="w-44"
          >
            <option value="all">All integrations</option>
            {instances.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </Select>
        )}

        <div className="flex items-center gap-1 rounded-md border border-border bg-surface p-0.5">
          {TIME_RANGES.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setRange(option.id)}
              className={cn(
                "rounded px-2 py-1 text-[11px] transition-colors",
                range === option.id
                  ? "bg-accent-muted font-medium text-accent"
                  : "text-muted hover:bg-surface-hover hover:text-text",
              )}
              title={option.label}
            >
              {option.shortLabel}
            </button>
          ))}
        </div>

        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-[11px] text-muted">
          <input
            type="checkbox"
            checked={compare}
            onChange={(e) => setCompare(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-border bg-surface-raised accent-[hsl(var(--accent))]"
          />
          Compare resources
        </label>
      </Card>

      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <LineChartIcon className="h-4 w-4 text-subtle" />
            <h2 className="text-[13px] font-semibold text-text">{meta.label}</h2>
            {data?.source && (
              <Badge tone={data.source === "upstream" ? "info" : "neutral"}>
                {data.source === "upstream" ? "upstream history" : "stored samples"}
              </Badge>
            )}
          </div>
          {stats && (
            <div className="flex flex-wrap items-center gap-4 text-[11px]">
              <Stat label="Latest" value={formatMetric(metric, stats.latest)} />
              <Stat label="Average" value={formatMetric(metric, stats.avg)} />
              <Stat label="Minimum" value={formatMetric(metric, stats.min)} />
              <Stat label="Maximum" value={formatMetric(metric, stats.max)} />
            </div>
          )}
        </div>

        {error ? (
          <div className="py-16 text-center">
            <p className="text-[13px] font-medium text-danger">Could not load metrics</p>
            <p className="mt-1 text-[11px] text-subtle">{error}</p>
          </div>
        ) : unsupportedEverywhere && chart.data.length === 0 ? (
          <div className="py-16 text-center">
            <p className="text-[13px] font-medium text-text">
              {meta.label} is not reported by the connected services
            </p>
            <p className="mx-auto mt-1 max-w-md text-[11px] text-subtle">
              Every enabled integration declares this metric as unavailable from its upstream
              API, so no samples will ever be stored for it. This is a limitation of the
              source, not a collection failure.
            </p>
          </div>
        ) : (
          <TimeSeriesChart
            data={chart.data}
            series={chart.keys}
            metric={metric}
            range={range}
            height={320}
            loading={loading && !data}
            emptyMessage="No samples stored for this metric in the selected range."
          />
        )}

        {data && data.series && data.series.length > 1 && !compare && (
          <p className="mt-3 text-[10px] text-subtle">
            {data.series.length} resources reported this metric. Enable “Compare resources”
            to overlay them.
          </p>
        )}
      </Card>

      {loading && !data && (
        <Card className="p-4">
          <Skeleton className="h-8 w-full" />
        </Card>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span className="text-subtle">{label}</span>
      <span className="font-medium tabular text-text">{value}</span>
    </span>
  );
}
