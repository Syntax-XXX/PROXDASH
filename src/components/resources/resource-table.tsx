"use client";

import * as React from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { StatusDot } from "@/components/ui/badge";
import { Progress, Skeleton } from "@/components/ui/progress";
import { useApi, useLiveRefresh } from "@/lib/hooks/use-api";
import {
  formatBytes,
  formatMetric,
  formatPercent,
  formatRelativeTime,
  statusTone,
} from "@/lib/utils/format";

/**
 * Resource table.
 *
 * One table component renders nodes, virtual machines, containers, and storage.
 * Columns are declared per kind; values are read from the normalized `metrics`
 * map, which is why no per-integration code is needed here.
 */

export interface ResourceRow {
  id: string;
  integrationInstanceId: string;
  integrationName: string;
  moduleId: string;
  kind: string;
  scopeId: string;
  name: string;
  parentScopeId: string | null;
  status: string;
  metrics: Record<string, number>;
  attributes: Record<string, string | number | boolean | null>;
  details: Record<string, unknown>;
  updatedAt: string;
}

/**
 * Reads a normalized attribute. The core only ever reads `attributes`, never
 * `details`, which is vendor-specific.
 */
function attributeText(
  row: ResourceRow,
  name: string,
): string | null {
  const value = row.attributes?.[name];
  if (value === null || value === undefined || value === "") return null;
  return String(value);
}

interface Column {
  key: string;
  label: string;
  align?: "left" | "right";
  metric?: string;
  render?: (row: ResourceRow) => React.ReactNode;
  secondary?: boolean;
}

function toneFor(status: string): "ok" | "critical" | "warn" | "neutral" {
  const tone = statusTone(status);
  return tone === "ok"
    ? "ok"
    : tone === "critical"
      ? "critical"
      : tone === "warn"
        ? "warn"
        : "neutral";
}

function percentOf(row: ResourceRow, usedKey: string, totalKey: string): number | null {
  const used = row.metrics[usedKey];
  const total = row.metrics[totalKey];
  if (typeof used !== "number" || typeof total !== "number" || total <= 0) return null;
  return (used / total) * 100;
}

function usageTone(percent: number | null, okTone: "accent" | "ok" = "accent") {
  if (percent === null) return okTone;
  if (percent >= 90) return "critical" as const;
  if (percent >= 75) return "warn" as const;
  return okTone;
}

const NAME_CELL = (row: ResourceRow, subtitle: string) => (
  <div className="flex items-center gap-2">
    <StatusDot tone={toneFor(row.status)} pulse={row.status === "online" || row.status === "running"} />
    <div className="min-w-0">
      <p className="truncate font-medium text-text">{row.name}</p>
      <p className="truncate text-[10px] text-subtle">{subtitle}</p>
    </div>
  </div>
);

function CpuCell({ row }: { row: ResourceRow }) {
  const percent = typeof row.metrics.cpu === "number" ? row.metrics.cpu * 100 : null;
  return (
    <div className="min-w-20">
      <p className="tabular text-text">{formatPercent(percent)}</p>
      <Progress value={percent} className="mt-1" tone={usageTone(percent)} />
    </div>
  );
}

function MemCell({ row }: { row: ResourceRow }) {
  const percent = percentOf(row, "mem_used", "mem_total");
  return (
    <div className="min-w-20">
      <p className="tabular text-text">{formatPercent(percent)}</p>
      <p className="text-[10px] text-subtle">
        {formatBytes(row.metrics.mem_used)} / {formatBytes(row.metrics.mem_total)}
      </p>
    </div>
  );
}

function NetCell({ row }: { row: ResourceRow }) {
  return (
    <span className="text-[11px]">
      <span className="text-info">↓ {formatMetric("net_in", row.metrics.net_in)}</span>
      <br />
      <span className="text-chart-5">↑ {formatMetric("net_out", row.metrics.net_out)}</span>
    </span>
  );
}

const STATUS_CELL: Column = {
  key: "status",
  label: "Status",
  render: (row) => <span className="capitalize text-muted">{row.status}</span>,
};

const COLUMNS: Record<string, Column[]> = {
  node: [
    {
      key: "name",
      label: "Node",
      render: (row) =>
        NAME_CELL(
          row,
          [row.integrationName, attributeText(row, "cpu_model")]
            .filter(Boolean)
            .join(" · "),
        ),
    },
    STATUS_CELL,
    { key: "cpu", label: "CPU", align: "right", render: (row) => <CpuCell row={row} /> },
    { key: "mem", label: "Memory", align: "right", render: (row) => <MemCell row={row} /> },
    {
      key: "swap",
      label: "Swap",
      align: "right",
      secondary: true,
      render: (row) => formatPercent(percentOf(row, "swap_used", "swap_total")),
    },
    {
      key: "load",
      label: "Load average",
      align: "right",
      secondary: true,
      render: (row) =>
        typeof row.metrics.load1 === "number"
          ? `${row.metrics.load1.toFixed(2)} / ${(row.metrics.load5 ?? 0).toFixed(2)} / ${(row.metrics.load15 ?? 0).toFixed(2)}`
          : "—",
    },
    { key: "net", label: "Network", align: "right", secondary: true, render: (row) => <NetCell row={row} /> },
    { key: "uptime", label: "Uptime", align: "right", secondary: true, metric: "uptime" },
  ],
  vm: [
    {
      key: "name",
      label: "Virtual machine",
      render: (row) => NAME_CELL(row, `${row.scopeId} · ${row.parentScopeId ?? row.integrationName}`),
    },
    STATUS_CELL,
    { key: "cpu", label: "CPU", align: "right", render: (row) => <CpuCell row={row} /> },
    { key: "mem", label: "Memory", align: "right", render: (row) => <MemCell row={row} /> },
    {
      key: "disk",
      label: "Disk",
      align: "right",
      secondary: true,
      render: (row) => (
        <span className="text-[11px]">
          {formatBytes(row.metrics.disk_used)} / {formatBytes(row.metrics.disk_total)}
        </span>
      ),
    },
    { key: "net", label: "Network", align: "right", secondary: true, render: (row) => <NetCell row={row} /> },
    { key: "uptime", label: "Uptime", align: "right", secondary: true, metric: "uptime" },
  ],
  container: [
    {
      key: "name",
      label: "Container",
      render: (row) => NAME_CELL(row, `${row.scopeId} · ${row.parentScopeId ?? row.integrationName}`),
    },
    STATUS_CELL,
    { key: "cpu", label: "CPU", align: "right", render: (row) => <CpuCell row={row} /> },
    { key: "mem", label: "Memory", align: "right", render: (row) => <MemCell row={row} /> },
    { key: "net", label: "Network", align: "right", secondary: true, render: (row) => <NetCell row={row} /> },
    { key: "uptime", label: "Uptime", align: "right", secondary: true, metric: "uptime" },
  ],
  storage: [
    {
      key: "name",
      label: "Storage",
      render: (row) =>
        NAME_CELL(
          row,
          [
            attributeText(row, "storage_type") ?? "unknown type",
            row.parentScopeId,
          ]
            .filter(Boolean)
            .join(" · "),
        ),
    },
    STATUS_CELL,
    { key: "disk_total", label: "Capacity", align: "right", metric: "disk_total" },
    { key: "disk_used", label: "Used", align: "right", metric: "disk_used" },
    { key: "disk_free", label: "Available", align: "right", secondary: true, metric: "disk_free" },
    {
      key: "usage",
      label: "Usage",
      align: "right",
      render: (row) => {
        const percent =
          typeof row.metrics.disk_usage_percent === "number"
            ? row.metrics.disk_usage_percent
            : percentOf(row, "disk_used", "disk_total");
        return (
          <div className="min-w-24">
            <p className="tabular text-text">{formatPercent(percent)}</p>
            <Progress value={percent} className="mt-1" tone={usageTone(percent, "ok")} />
          </div>
        );
      },
    },
  ],
};

export function ResourceTable({
  kind,
  emptyTitle,
  emptyDescription,
  initialSearch,
  initialInstance,
}: {
  kind: string;
  emptyTitle: string;
  emptyDescription: string;
  initialSearch?: string;
  initialInstance?: string;
}) {
  const [search, setSearch] = React.useState(initialSearch ?? "");
  const [debounced, setDebounced] = React.useState(search);
  const [statusFilter, setStatusFilter] = React.useState("all");
  const [instanceFilter, setInstanceFilter] = React.useState(initialInstance ?? "all");
  const [sort, setSort] = React.useState("name");

  React.useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const url = React.useMemo(() => {
    const params = new URLSearchParams({ kind, limit: "300" });
    if (debounced) params.set("q", debounced);
    if (instanceFilter !== "all") params.set("instance", instanceFilter);
    return `/api/resources?${params.toString()}`;
  }, [kind, debounced, instanceFilter]);

  const { data, loading, error, refresh } = useApi<{ total: number; resources: ResourceRow[] }>(url);
  const { connected } = useLiveRefresh(refresh, { fallbackIntervalMs: 45_000 });

  const columns = COLUMNS[kind] ?? COLUMNS.node;

  const instances = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const row of data?.resources ?? []) {
      map.set(row.integrationInstanceId, row.integrationName);
    }
    return [...map.entries()];
  }, [data]);

  const rows = React.useMemo(() => {
    let result = data?.resources ?? [];
    if (statusFilter !== "all") {
      result = result.filter((row) =>
        statusFilter === "up"
          ? row.status === "online" || row.status === "running"
          : row.status !== "online" && row.status !== "running",
      );
    }
    const sorted = [...result];
    sorted.sort((a, b) => {
      if (sort === "cpu") return (b.metrics.cpu ?? 0) - (a.metrics.cpu ?? 0);
      if (sort === "mem") {
        return (
          (percentOf(b, "mem_used", "mem_total") ?? 0) -
          (percentOf(a, "mem_used", "mem_total") ?? 0)
        );
      }
      if (sort === "usage") {
        return (
          (b.metrics.disk_usage_percent ?? percentOf(b, "disk_used", "disk_total") ?? 0) -
          (a.metrics.disk_usage_percent ?? percentOf(a, "disk_used", "disk_total") ?? 0)
        );
      }
      return a.name.localeCompare(b.name);
    });
    return sorted;
  }, [data, statusFilter, sort]);

  const hasFilters = Boolean(search) || statusFilter !== "all" || instanceFilter !== "all";
  const newestUpdate = rows.length > 0 ? rows[0].updatedAt : null;

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by name or id…"
            className="pl-8"
            aria-label="Filter resources"
          />
        </div>

        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
          className="w-32"
        >
          <option value="all">All states</option>
          <option value="up">Online / running</option>
          <option value="down">Stopped / offline</option>
        </Select>

        {instances.length > 1 && (
          <Select
            value={instanceFilter}
            onChange={(e) => setInstanceFilter(e.target.value)}
            aria-label="Filter by integration"
            className="w-44"
          >
            <option value="all">All integrations</option>
            {instances.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        )}

        <Select
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          aria-label="Sort resources"
          className="w-36"
        >
          <option value="name">Sort: name</option>
          <option value="cpu">Sort: CPU</option>
          {kind !== "storage" && <option value="mem">Sort: memory</option>}
          {kind === "storage" && <option value="usage">Sort: usage</option>}
        </Select>

        {hasFilters && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch("");
              setStatusFilter("all");
              setInstanceFilter("all");
            }}
          >
            <X className="h-3.5 w-3.5" />
            Clear
          </Button>
        )}
      </div>

      {error ? (
        <div className="px-4 py-10 text-center">
          <p className="text-[13px] font-medium text-danger">Could not load resources</p>
          <p className="mt-1 text-[11px] text-subtle">{error}</p>
          <Button variant="secondary" size="sm" onClick={refresh} className="mt-3">
            Retry
          </Button>
        </div>
      ) : (
        <div className="scrollbar-thin overflow-x-auto">
          <table className="w-full border-collapse text-[12px] tabular">
            <thead>
              <tr className="border-b border-border">
                {columns.map((column) => (
                  <th
                    key={column.key}
                    className={cn(
                      "whitespace-nowrap px-3 py-2 text-[10px] font-medium uppercase tracking-wider text-subtle",
                      column.align === "right" ? "text-right" : "text-left",
                      column.secondary && "hidden lg:table-cell",
                    )}
                  >
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {loading && !data ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i}>
                    {columns.map((column) => (
                      <td
                        key={column.key}
                        className={cn("px-3 py-2.5", column.secondary && "hidden lg:table-cell")}
                      >
                        <Skeleton className="h-4 w-full" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-16 text-center">
                    <p className="text-[13px] font-medium text-muted">{emptyTitle}</p>
                    <p className="mx-auto mt-1 max-w-md text-[11px] leading-relaxed text-subtle">
                      {emptyDescription}
                    </p>
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-border-subtle transition-colors last:border-0 hover:bg-surface-hover"
                  >
                    {columns.map((column) => (
                      <td
                        key={column.key}
                        className={cn(
                          "px-3 py-2.5 align-middle",
                          column.align === "right" ? "text-right" : "text-left",
                          column.secondary && "hidden lg:table-cell",
                        )}
                      >
                        {column.render
                          ? column.render(row)
                          : column.metric
                            ? formatMetric(column.metric, row.metrics[column.metric])
                            : "—"}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2 text-[10px] text-subtle">
        <span>
          {rows.length} of {data?.total ?? 0}
          {hasFilters && " (filtered)"}
        </span>
        <span className="flex items-center gap-2">
          <span className="flex items-center gap-1.5">
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                connected ? "bg-success" : "bg-neutral-status",
              )}
            />
            {connected ? "Live updates" : "Polling"}
          </span>
          {newestUpdate && <span>· updated {formatRelativeTime(newestUpdate)}</span>}
        </span>
      </div>
    </Card>
  );
}
