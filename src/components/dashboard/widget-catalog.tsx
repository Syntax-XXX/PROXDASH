"use client";

import * as React from "react";
import {
  Activity,
  Bell,
  Boxes,
  CircleGauge,
  FileClock,
  HardDrive,
  Network,
  Server,
  TrendingUp,
} from "lucide-react";
import { WidgetFrame, WidgetEmpty, WidgetError } from "./widget-frame";
import { StatTile, UsageBar } from "@/components/ui/stat-tile";
import { Sparkline, TimeSeriesChart, type ChartPoint } from "@/components/charts/time-series-chart";
import { Badge, StatusDot } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/progress";
import { useApi } from "@/lib/hooks/use-api";
import { metricMeta, METRIC_META } from "@/lib/metrics/catalog";
import {
  formatBytes,
  formatCount,
  formatMetric,
  formatRate,
  formatRelativeTime,
  statusTone,
} from "@/lib/utils/format";
import type { TimeRangeId } from "@/lib/metrics/ranges";
import type { WidgetDefinition } from "@/lib/modules/types";
import type { Tone } from "@/components/ui/badge";

/**
 * Widget registry.
 *
 * Each entry is a self-contained widget that fetches only what it needs from
 * the public API. Widgets are core contributions — they read normalized data,
 * so a widget works with every integration that reports the relevant metrics.
 *
 * The Proxmox module contributes additional widgets through its manifest; both
 * kinds are offered in the same palette.
 */

export interface StatusResponse {
  integrations: {
    total: number;
    healthy: number;
    failing: number;
    modulesEnabled: number;
    instances: Array<{
      id: string;
      name: string;
      moduleId: string;
      healthStatus: string;
      healthMessage: string | null;
      lastPolledAt: string | null;
    }>;
  };
  resources: {
    nodes: number;
    nodesOnline: number;
    nodesOffline: number;
    vms: number;
    vmsRunning: number;
    containers: number;
    containersRunning: number;
    storages: number;
    storagesOnline: number;
  };
  usage: {
    cpuPercent: number | null;
    memPercent: number | null;
    memUsed: number;
    memTotal: number;
    storagePercent: number | null;
    storageUsed: number;
    storageTotal: number;
    netIn: number;
    netOut: number;
  };
  alerts: { firing: number; critical: number; warning: number; resolved: number };
  events24h: Record<string, number>;
  poller: {
    running: boolean;
    cycle: number;
    lastTickAt: string | null;
    lastError: string | null;
    lastDurationMs: number | null;
  };
}

export interface WidgetProps {
  config: Record<string, unknown>;
  title: string;
  editing: boolean;
  onRemove?: () => void;
  dragHandleProps?: Record<string, unknown>;
}

export interface WidgetRuntime {
  id: string;
  title: string;
  description: string;
  icon: React.ReactNode;
  defaultSize: { w: number; h: number };
  minSize: { w: number; h: number };
  /** Widgets are only offered when the matching capability is present. */
  requiresCapabilities?: string[];
  render: (props: WidgetProps) => React.ReactNode;
}

/* ------------------------------------------------------------------------- */
/* Shared helpers                                                             */
/* ------------------------------------------------------------------------- */

function useStatus(live = true) {
  return useApi<StatusResponse>("/api/status", {
    live,
    fallbackIntervalMs: 45_000,
  });
}

/** Build chart points from per-series API output. */
function buildChartData(
  series: Array<{ scopeId: string; points: Array<{ t: number; v: number }> }>,
  maxSeries = 6,
): { data: ChartPoint[]; keys: Array<{ key: string; label: string }> } {
  const limited = series.slice(0, maxSeries);
  const byTime = new Map<number, ChartPoint>();
  for (const s of limited) {
    const key = `s_${s.scopeId.replace(/[^a-zA-Z0-9]/g, "_")}`;
    for (const point of s.points) {
      let row = byTime.get(point.t);
      if (!row) {
        row = { t: point.t };
        byTime.set(point.t, row);
      }
      row[key] = point.v;
    }
  }
  return {
    data: [...byTime.values()].sort((a, b) => a.t - b.t),
    keys: limited.map((s) => ({
      key: `s_${s.scopeId.replace(/[^a-zA-Z0-9]/g, "_")}`,
      label: s.scopeId,
    })),
  };
}

const EMPTY_HINT = {
  title: "No data yet",
  description:
    "Add an integration under Integrations → Add Integration. Widgets populate after the first collection cycle.",
};

/* ------------------------------------------------------------------------- */
/* Widgets                                                                    */
/* ------------------------------------------------------------------------- */

function InfrastructureHealthWidget({ title, editing, onRemove, dragHandleProps }: WidgetProps) {
  const { data, loading, error, refresh } = useStatus();
  const health = data
    ? data.integrations.failing === 0
      ? "healthy"
      : data.integrations.healthy === 0
        ? "critical"
        : "degraded"
    : null;
  const tone: Tone = health === "healthy" ? "ok" : health === "critical" ? "critical" : "warn";

  return (
    <WidgetFrame
      title={title}
      subtitle="Overall state across all integrations"
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
    >
      {error ? (
        <WidgetError message={error} onRetry={refresh} />
      ) : loading && !data ? (
        <div className="space-y-3">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      ) : !data || data.integrations.total === 0 ? (
        <WidgetEmpty
          icon={<Activity className="h-6 w-6" />}
          title={EMPTY_HINT.title}
          description={EMPTY_HINT.description}
        />
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border ${
                tone === "ok"
                  ? "border-success/30 bg-success/10 text-success"
                  : tone === "critical"
                    ? "border-danger/30 bg-danger/10 text-danger"
                    : "border-warning/30 bg-warning/10 text-warning"
              }`}
            >
              <Activity className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-lg font-semibold capitalize leading-tight text-text">
                {health}
              </p>
              <p className="text-[11px] text-subtle">
                {data.integrations.healthy} of {data.integrations.total} connections healthy
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            {data.integrations.instances.slice(0, 5).map((instance) => {
              const t = statusTone(instance.healthStatus);
              return (
                <div key={instance.id} className="flex items-center gap-2 text-[11px]">
                  <StatusDot
                    tone={t === "ok" ? "ok" : t === "critical" ? "critical" : "warn"}
                    pulse={t !== "ok"}
                  />
                  <span className="min-w-0 flex-1 truncate text-muted">{instance.name}</span>
                  <span className="shrink-0 capitalize text-subtle">
                    {instance.healthStatus}
                  </span>
                </div>
              );
            })}
          </div>

          {data.poller.lastTickAt && (
            <p className="border-t border-border-subtle pt-2 text-[10px] text-subtle">
              Last collection {formatRelativeTime(data.poller.lastTickAt)}
              {data.poller.lastDurationMs !== null &&
                ` · ${data.poller.lastDurationMs} ms`}
            </p>
          )}
        </div>
      )}
    </WidgetFrame>
  );
}

function ConnectedServicesWidget({ title, editing, onRemove, dragHandleProps }: WidgetProps) {
  const { data, loading } = useStatus();
  return (
    <WidgetFrame
      title={title}
      subtitle="Configured integration connections"
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
    >
      <StatTile
        label="Connected services"
        value={data ? formatCount(data.integrations.total) : "—"}
        icon={<Boxes className="h-3.5 w-3.5" />}
        loading={loading && !data}
        secondary={
          data
            ? `${data.integrations.modulesEnabled} module${data.integrations.modulesEnabled === 1 ? "" : "s"} enabled`
            : undefined
        }
        hint={
          data && data.integrations.failing > 0
            ? `${data.integrations.failing} connection${data.integrations.failing === 1 ? "" : "s"} need attention`
            : undefined
        }
        tone={data && data.integrations.failing > 0 ? "warn" : "accent"}
      />
    </WidgetFrame>
  );
}

function NodeSummaryWidget({ title, editing, onRemove, dragHandleProps }: WidgetProps) {
  const { data, loading } = useStatus();
  const nodes = data?.resources;
  const online = nodes?.nodesOnline ?? 0;
  const offline = nodes?.nodesOffline ?? 0;

  return (
    <WidgetFrame
      title={title}
      subtitle="Physical and virtual hosts"
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
    >
      {loading && !data ? (
        <Skeleton className="h-24 w-full" />
      ) : !nodes || nodes.nodes === 0 ? (
        <WidgetEmpty
          icon={<Server className="h-6 w-6" />}
          title="No nodes reporting"
          description={EMPTY_HINT.description}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-semibold tabular text-text">
              {formatCount(nodes.nodes)}
            </span>
            <span className="text-[11px] text-subtle">nodes</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-md border border-border-subtle bg-surface-raised p-2.5">
              <div className="flex items-center gap-1.5">
                <StatusDot tone="ok" />
                <span className="text-[10px] uppercase tracking-wider text-subtle">Online</span>
              </div>
              <p className="mt-1 text-lg font-semibold tabular text-text">{online}</p>
            </div>
            <div className="rounded-md border border-border-subtle bg-surface-raised p-2.5">
              <div className="flex items-center gap-1.5">
                <StatusDot tone={offline > 0 ? "critical" : "neutral"} />
                <span className="text-[10px] uppercase tracking-wider text-subtle">Offline</span>
              </div>
              <p className="mt-1 text-lg font-semibold tabular text-text">{offline}</p>
            </div>
          </div>
          <div className="space-y-1 border-t border-border-subtle pt-3 text-[11px]">
            <Row label="Virtual machines" value={`${nodes.vmsRunning} / ${nodes.vms}`} />
            <Row label="Containers" value={`${nodes.containersRunning} / ${nodes.containers}`} />
            <Row label="Storage pools" value={`${nodes.storagesOnline} / ${nodes.storages}`} />
          </div>
        </div>
      )}
    </WidgetFrame>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-subtle">{label}</span>
      <span className="font-medium tabular text-muted">{value}</span>
    </div>
  );
}

function MetricGaugeWidget({
  config,
  title,
  editing,
  onRemove,
  dragHandleProps,
}: WidgetProps) {
  const metric = typeof config.metric === "string" ? config.metric : "cpu";
  const { data, loading } = useStatus();
  const percent =
    metric === "cpu"
      ? data?.usage.cpuPercent
      : metric === "mem_used"
        ? data?.usage.memPercent
        : metric === "disk_used"
          ? data?.usage.storagePercent
          : null;

  const meta = metricMeta(metric);
  const detail = (() => {
    if (!data) return undefined;
    if (metric === "mem_used")
      return `${formatBytes(data.usage.memUsed)} of ${formatBytes(data.usage.memTotal)}`;
    if (metric === "disk_used")
      return `${formatBytes(data.usage.storageUsed)} of ${formatBytes(data.usage.storageTotal)}`;
    return undefined;
  })();

  return (
    <WidgetFrame
      title={title}
      subtitle={meta.label}
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
    >
      <StatTile
        label={meta.label}
        value={percent === null || percent === undefined ? "—" : `${percent.toFixed(1)}%`}
        icon={<CircleGauge className="h-3.5 w-3.5" />}
        gaugePercent={percent ?? null}
        loading={loading && !data}
        secondary={detail}
        tone={metric === "cpu" ? "accent" : "info"}
      />
    </WidgetFrame>
  );
}

function StorageSummaryWidget({ title, editing, onRemove, dragHandleProps }: WidgetProps) {
  const { data, loading } = useStatus();
  const usage = data?.usage;
  const percent = usage?.storagePercent ?? null;

  return (
    <WidgetFrame
      title={title}
      subtitle="Aggregate capacity across all pools"
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
    >
      {loading && !data ? (
        <Skeleton className="h-24 w-full" />
      ) : !usage || usage.storageTotal === 0 ? (
        <WidgetEmpty
          icon={<HardDrive className="h-6 w-6" />}
          title="No storage reported"
          description={EMPTY_HINT.description}
        />
      ) : (
        <div className="space-y-4">
          <div>
            <div className="flex items-baseline justify-between">
              <span className="text-2xl font-semibold tabular text-text">
                {percent === null ? "—" : `${percent.toFixed(1)}%`}
              </span>
              <span className="text-[11px] text-subtle">
                {formatBytes(usage.storageUsed)} / {formatBytes(usage.storageTotal)}
              </span>
            </div>
            <Progress
              value={percent}
              tone={percent !== null && percent >= 90 ? "critical" : percent !== null && percent >= 75 ? "warn" : "ok"}
              className="mt-2.5"
            />
          </div>
          <div className="space-y-1 border-t border-border-subtle pt-3 text-[11px]">
            <Row label="Pools" value={formatCount(data.resources.storages)} />
            <Row label="Free" value={formatBytes(usage.storageTotal - usage.storageUsed)} />
          </div>
        </div>
      )}
    </WidgetFrame>
  );
}

function NetworkTrafficWidget({ title, editing, onRemove, dragHandleProps }: WidgetProps) {
  const { data, loading, refresh, error } = useStatus();
  const usage = data?.usage;

  return (
    <WidgetFrame
      title={title}
      subtitle="Aggregate throughput across nodes and guests"
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
    >
      {error ? (
        <WidgetError message={error} onRetry={refresh} />
      ) : loading && !data ? (
        <Skeleton className="h-24 w-full" />
      ) : !usage ? (
        <WidgetEmpty icon={<Network className="h-6 w-6" />} title="No traffic reported" />
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-md border border-border-subtle bg-surface-raised p-3">
            <p className="text-[10px] uppercase tracking-wider text-subtle">Inbound</p>
            <p className="mt-1 text-lg font-semibold tabular text-text">
              {formatRate(usage.netIn)}
            </p>
          </div>
          <div className="rounded-md border border-border-subtle bg-surface-raised p-3">
            <p className="text-[10px] uppercase tracking-wider text-subtle">Outbound</p>
            <p className="mt-1 text-lg font-semibold tabular text-text">
              {formatRate(usage.netOut)}
            </p>
          </div>
        </div>
      )}
    </WidgetFrame>
  );
}

function MetricChartWidget({
  config,
  title,
  editing,
  onRemove,
  dragHandleProps,
}: WidgetProps) {
  const metric = typeof config.metric === "string" ? config.metric : "cpu";
  const kind = typeof config.kind === "string" ? config.kind : "node";
  const range = (typeof config.range === "string" ? config.range : "6h") as TimeRangeId;
  const meta = metricMeta(metric);

  const { data, loading, error, refresh } = useApi<{
    points: Array<{ t: number; v: number }>;
    series?: Array<{ scopeId: string; points: Array<{ t: number; v: number }> }>;
    source: string;
  }>(`/api/metrics/series?metric=${metric}&kind=${kind}&range=${range}`, {
    live: true,
    fallbackIntervalMs: 60_000,
  });

  const chart = React.useMemo(() => {
    if (!data) return { data: [] as ChartPoint[], keys: [] };
    if (data.series && data.series.length > 0) return buildChartData(data.series);
    return {
      data: data.points.map((p) => ({ t: p.t, value: p.v })) as ChartPoint[],
      keys: [{ key: "value", label: meta.label }],
    };
  }, [data, meta.label]);

  return (
    <WidgetFrame
      title={title}
      subtitle={`${meta.label} · last ${range}`}
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
    >
      {error ? (
        <WidgetError message={error} onRetry={refresh} />
      ) : (
        <TimeSeriesChart
          data={chart.data}
          series={chart.keys}
          metric={metric}
          range={range}
          height={160}
          loading={loading && !data}
          emptyMessage="Collecting samples…"
        />
      )}
    </WidgetFrame>
  );
}

function RecentEventsWidget({ title, editing, onRemove, dragHandleProps }: WidgetProps) {
  const { data, loading, error, refresh } = useApi<{
    events: Array<{
      id: string;
      severity: string;
      title: string;
      message: string | null;
      integrationName: string | null;
      occurredAt: string;
    }>;
  }>("/api/events?limit=8", { live: true, fallbackIntervalMs: 60_000 });

  const severityTone = (severity: string): Tone =>
    severity === "critical" || severity === "error"
      ? "critical"
      : severity === "warning"
        ? "warn"
        : "info";

  return (
    <WidgetFrame
      title={title}
      subtitle="Newest first"
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
    >
      {error ? (
        <WidgetError message={error} onRetry={refresh} />
      ) : loading && !data ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      ) : !data || data.events.length === 0 ? (
        <WidgetEmpty
          icon={<FileClock className="h-6 w-6" />}
          title="No events recorded"
          description="Collection failures, state changes, and resolved alerts appear here."
        />
      ) : (
        <ul className="space-y-2">
          {data.events.map((event) => (
            <li key={event.id} className="flex gap-2">
              <span className="mt-1.5 shrink-0">
                <StatusDot tone={severityTone(event.severity)} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11px] font-medium text-text">{event.title}</p>
                <p className="text-[10px] text-subtle">
                  {event.integrationName ? `${event.integrationName} · ` : ""}
                  {formatRelativeTime(event.occurredAt)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </WidgetFrame>
  );
}

function ActiveAlertsWidget({ title, editing, onRemove, dragHandleProps }: WidgetProps) {
  const { data, loading, error, refresh } = useApi<{
    counts: { firing: number; critical: number; warning: number; resolved: number };
    alerts: Array<{
      id: string;
      severity: string;
      title: string;
      status: string;
      lastSeenAt: string;
      integrationName: string | null;
    }>;
  }>("/api/alerts?status=firing", { live: true, fallbackIntervalMs: 60_000 });

  return (
    <WidgetFrame
      title={title}
      subtitle="Currently firing"
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
      actions={
        data && data.counts.firing > 0 ? (
          <Badge tone="critical">{data.counts.firing}</Badge>
        ) : undefined
      }
    >
      {error ? (
        <WidgetError message={error} onRetry={refresh} />
      ) : loading && !data ? (
        <Skeleton className="h-20 w-full" />
      ) : !data || data.alerts.length === 0 ? (
        <WidgetEmpty
          icon={<Bell className="h-6 w-6" />}
          title="No active alerts"
          description="Create rules under Alerts → Rules to be notified about thresholds and outages."
        />
      ) : (
        <ul className="space-y-2">
          {data.alerts.slice(0, 6).map((alert) => (
            <li key={alert.id} className="flex items-start gap-2">
              <span className="mt-1.5 shrink-0">
                <StatusDot
                  tone={alert.severity === "critical" ? "critical" : "warn"}
                  pulse
                />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11px] font-medium text-text">{alert.title}</p>
                <p className="text-[10px] text-subtle">
                  {alert.integrationName ? `${alert.integrationName} · ` : ""}
                  {formatRelativeTime(alert.lastSeenAt)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </WidgetFrame>
  );
}

function TopConsumersWidget({ title, editing, onRemove, dragHandleProps }: WidgetProps) {
  const { data, loading } = useApi<{
    resources: Array<{
      id: string;
      kind: string;
      name: string;
      scopeId: string;
      integrationName: string;
      metrics: Record<string, number>;
    }>;
  }>("/api/resources?kind=vm,container&limit=200", {
    live: true,
    fallbackIntervalMs: 60_000,
  });

  const top = React.useMemo(() => {
    if (!data) return [];
    return [...data.resources]
      .filter((r) => typeof r.metrics.cpu === "number")
      .sort((a, b) => (b.metrics.cpu ?? 0) - (a.metrics.cpu ?? 0))
      .slice(0, 6);
  }, [data]);

  return (
    <WidgetFrame
      title={title}
      subtitle="Highest CPU usage across guests"
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
    >
      {loading && !data ? (
        <Skeleton className="h-24 w-full" />
      ) : top.length === 0 ? (
        <WidgetEmpty
          icon={<TrendingUp className="h-6 w-6" />}
          title="No guest metrics"
          description={EMPTY_HINT.description}
        />
      ) : (
        <ul className="space-y-2.5">
          {top.map((resource) => {
            const percent = (resource.metrics.cpu ?? 0) * 100;
            return (
              <li key={resource.id}>
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="min-w-0 truncate text-muted">{resource.name}</span>
                  <span className="shrink-0 font-medium tabular text-text">
                    {percent.toFixed(1)}%
                  </span>
                </div>
                <Progress
                  value={percent}
                  tone={percent >= 90 ? "critical" : percent >= 75 ? "warn" : "accent"}
                  className="mt-1"
                />
              </li>
            );
          })}
        </ul>
      )}
    </WidgetFrame>
  );
}

function GuestDistributionWidget({ title, editing, onRemove, dragHandleProps }: WidgetProps) {
  const { data, loading } = useStatus();
  const resources = data?.resources;

  return (
    <WidgetFrame
      title={title}
      subtitle="Guests by runtime state"
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
    >
      {loading && !data ? (
        <Skeleton className="h-24 w-full" />
      ) : !resources || resources.vms + resources.containers === 0 ? (
        <WidgetEmpty
          icon={<Boxes className="h-6 w-6" />}
          title="No guests reported"
          description={EMPTY_HINT.description}
        />
      ) : (
        <div className="space-y-4">
          <UsageBar
            segments={[
              {
                label: "Running VMs",
                value: resources.vmsRunning,
                color: "hsl(var(--chart-1))",
              },
              {
                label: "Stopped VMs",
                value: Math.max(0, resources.vms - resources.vmsRunning),
                color: "hsl(var(--border-strong))",
              },
              {
                label: "Running containers",
                value: resources.containersRunning,
                color: "hsl(var(--chart-2))",
              },
              {
                label: "Stopped containers",
                value: Math.max(0, resources.containers - resources.containersRunning),
                color: "hsl(var(--chart-4))",
              },
            ]}
          />
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-md border border-border-subtle bg-surface-raised p-2.5">
              <p className="text-[10px] uppercase tracking-wider text-subtle">VMs</p>
              <p className="mt-1 text-lg font-semibold tabular text-text">
                {resources.vmsRunning}
                <span className="text-xs font-normal text-subtle"> / {resources.vms}</span>
              </p>
            </div>
            <div className="rounded-md border border-border-subtle bg-surface-raised p-2.5">
              <p className="text-[10px] uppercase tracking-wider text-subtle">Containers</p>
              <p className="mt-1 text-lg font-semibold tabular text-text">
                {resources.containersRunning}
                <span className="text-xs font-normal text-subtle">
                  {" "}
                  / {resources.containers}
                </span>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3 border-t border-border-subtle pt-3 text-[10px] text-subtle">
            <Legend color="hsl(var(--chart-1))" label="Running VM" />
            <Legend color="hsl(var(--border-strong))" label="Stopped VM" />
            <Legend color="hsl(var(--chart-2))" label="Running container" />
            <Legend color="hsl(var(--chart-4))" label="Stopped container" />
          </div>
        </div>
      )}
    </WidgetFrame>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: color }} />
      {label}
    </span>
  );
}

function MetricSparklineWidget({
  config,
  title,
  editing,
  onRemove,
  dragHandleProps,
}: WidgetProps) {
  const metric = typeof config.metric === "string" ? config.metric : "net_in";
  const meta = metricMeta(metric);
  const { data, loading } = useApi<{ points: Array<{ t: number; v: number }> }>(
    `/api/metrics/series?metric=${metric}&kind=node&range=1h`,
    { live: true, fallbackIntervalMs: 60_000 },
  );

  const values = React.useMemo(() => data?.points.map((p) => p.v) ?? [], [data]);
  const latest = values.length > 0 ? values[values.length - 1] : null;

  return (
    <WidgetFrame
      title={title}
      subtitle={`${meta.label} · last hour`}
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
    >
      <StatTile
        label={meta.label}
        value={latest === null ? "—" : formatMetric(metric, latest)}
        loading={loading && !data}
        sparkline={values}
        tone="info"
      />
    </WidgetFrame>
  );
}

/* ------------------------------------------------------------------------- */
/* Catalog                                                                    */
/* ------------------------------------------------------------------------- */

export const CORE_WIDGETS: WidgetRuntime[] = [
  {
    id: "infrastructure-health",
    title: "Infrastructure health",
    description: "Overall state and per-connection health.",
    icon: <Activity className="h-4 w-4" />,
    defaultSize: { w: 4, h: 3 },
    minSize: { w: 3, h: 3 },
    render: (props) => <InfrastructureHealthWidget {...props} />,
  },
  {
    id: "connected-services",
    title: "Total connected services",
    description: "Number of configured integration connections.",
    icon: <Boxes className="h-4 w-4" />,
    defaultSize: { w: 3, h: 2 },
    minSize: { w: 3, h: 2 },
    render: (props) => <ConnectedServicesWidget {...props} />,
  },
  {
    id: "node-summary",
    title: "Nodes online / offline",
    description: "Host counts and guest rollup.",
    icon: <Server className="h-4 w-4" />,
    defaultSize: { w: 4, h: 3 },
    minSize: { w: 3, h: 3 },
    requiresCapabilities: ["nodes"],
    render: (props) => <NodeSummaryWidget {...props} />,
  },
  {
    id: "metric-gauge",
    title: "Usage gauge (CPU / RAM / storage)",
    description: "A single utilisation percentage as a ring gauge.",
    icon: <CircleGauge className="h-4 w-4" />,
    defaultSize: { w: 3, h: 2 },
    minSize: { w: 3, h: 2 },
    render: (props) => <MetricGaugeWidget {...props} />,
  },
  {
    id: "storage-summary",
    title: "Storage usage",
    description: "Aggregate capacity and free space.",
    icon: <HardDrive className="h-4 w-4" />,
    defaultSize: { w: 4, h: 3 },
    minSize: { w: 3, h: 3 },
    requiresCapabilities: ["storage"],
    render: (props) => <StorageSummaryWidget {...props} />,
  },
  {
    id: "metric-chart",
    title: "Metric chart",
    description: "Any normalized metric over a selectable time range.",
    icon: <TrendingUp className="h-4 w-4" />,
    defaultSize: { w: 6, h: 4 },
    minSize: { w: 4, h: 3 },
    render: (props) => <MetricChartWidget {...props} />,
  },
  {
    id: "network-chart",
    title: "Network traffic",
    description: "Aggregate inbound and outbound throughput.",
    icon: <Network className="h-4 w-4" />,
    defaultSize: { w: 4, h: 2 },
    minSize: { w: 3, h: 2 },
    requiresCapabilities: ["network"],
    render: (props) => <NetworkTrafficWidget {...props} />,
  },
  {
    id: "metric-sparkline",
    title: "Throughput sparkline",
    description: "Compact trend for a single metric.",
    icon: <TrendingUp className="h-4 w-4" />,
    defaultSize: { w: 3, h: 2 },
    minSize: { w: 3, h: 2 },
    render: (props) => <MetricSparklineWidget {...props} />,
  },
  {
    id: "recent-events",
    title: "Recent events",
    description: "The newest entries from the event feed.",
    icon: <FileClock className="h-4 w-4" />,
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 3, h: 3 },
    render: (props) => <RecentEventsWidget {...props} />,
  },
  {
    id: "active-alerts",
    title: "Active alerts",
    description: "Alerts that are currently firing.",
    icon: <Bell className="h-4 w-4" />,
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 3, h: 3 },
    render: (props) => <ActiveAlertsWidget {...props} />,
  },
  {
    id: "top-consumers",
    title: "Top CPU consumers",
    description: "Guests ranked by current CPU usage.",
    icon: <TrendingUp className="h-4 w-4" />,
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 3, h: 3 },
    requiresCapabilities: ["virtual-machines"],
    render: (props) => <TopConsumersWidget {...props} />,
  },
  {
    id: "guest-distribution",
    title: "Guest distribution",
    description: "Running versus stopped VMs and containers.",
    icon: <Boxes className="h-4 w-4" />,
    defaultSize: { w: 4, h: 4 },
    minSize: { w: 3, h: 3 },
    requiresCapabilities: ["virtual-machines"],
    render: (props) => <GuestDistributionWidget {...props} />,
  },
];

export function widgetRuntime(id: string): WidgetRuntime | undefined {
  return CORE_WIDGETS.find((w) => w.id === id);
}

/**
 * Widgets contributed by module manifests.
 *
 * A module widget renders the same normalized data as a core widget, so it is
 * presented through the same frame. This is what lets an integration ship
 * bespoke views without the core learning anything vendor-specific.
 */
export function moduleWidgetRuntime(
  definition: WidgetDefinition,
  render: (props: WidgetProps) => React.ReactNode,
): WidgetRuntime {
  return {
    id: definition.id,
    title: definition.title,
    description: definition.description ?? "",
    icon: <CircleGauge className="h-4 w-4" />,
    defaultSize: definition.defaultSize,
    minSize: definition.minSize ?? { w: 3, h: 3 },
    requiresCapabilities: definition.requiresCapabilities,
    render,
  };
}

export { METRIC_META, Sparkline };
