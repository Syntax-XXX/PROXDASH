"use client";

import * as React from "react";
import { HardDrive, MonitorPlay, Server } from "lucide-react";
import { WidgetFrame, WidgetEmpty, WidgetError } from "@/components/dashboard/widget-frame";
import { Progress, Skeleton } from "@/components/ui/progress";
import { StatusDot } from "@/components/ui/badge";
import { useApi } from "@/lib/hooks/use-api";
import type { ModuleWidgetComponent, ModuleWidgetProps } from "@/lib/modules/widget-types";
import {
  formatBytes,
  formatDuration,
  formatPercent,
  statusTone,
  usageLevel,
} from "@/lib/utils/format";

/**
 * Proxmox widget renderers.
 *
 * These read the same normalized `/api/resources` payload as core widgets, so
 * they work for any Proxmox connection without knowing which cluster it is.
 * They exist here — not in the core — because presenting cluster-specific
 * detail (nodes, guests, storage pools) is the module's responsibility.
 *
 * Values that Proxmox does not expose are omitted rather than estimated.
 */

interface ResourceItem {
  id: string;
  integrationName: string;
  kind: string;
  scopeId: string;
  name: string;
  parentScopeId: string | null;
  status: string;
  metrics: Record<string, number>;
  details: Record<string, unknown>;
}

interface ResourceResponse {
  total: number;
  resources: ResourceItem[];
}

type WidgetProps = ModuleWidgetProps;

function useResources(kind: string) {
  return useApi<ResourceResponse>(`/api/resources?kind=${kind}&limit=200`, {
    live: true,
    fallbackIntervalMs: 45_000,
  });
}

function toneFor(status: string): "ok" | "critical" | "warn" | "neutral" {
  const tone = statusTone(status);
  if (tone === "ok") return "ok";
  if (tone === "critical") return "critical";
  if (tone === "warn") return "warn";
  return "neutral";
}

/* ------------------------------------------------------------------------- */
/* Node summary                                                               */
/* ------------------------------------------------------------------------- */

function ProxmoxNodeSummary({ title, editing, onRemove, dragHandleProps }: WidgetProps) {
  const { data, loading, error, refresh } = useResources("node");
  const nodes = (data?.resources ?? []).filter((r) => r.scopeId !== "__integration__");

  return (
    <WidgetFrame
      title={title}
      subtitle="Live node utilisation"
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
    >
      {error ? (
        <WidgetError message={error} onRetry={refresh} />
      ) : loading && !data ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : nodes.length === 0 ? (
        <WidgetEmpty
          icon={<Server className="h-6 w-6" />}
          title="No Proxmox nodes reporting"
          description="Check the connection under Integrations, then wait for the next collection cycle."
        />
      ) : (
        <ul className="space-y-2.5">
          {nodes.map((node) => {
            const cpu = typeof node.metrics.cpu === "number" ? node.metrics.cpu * 100 : null;
            const memPercent =
              typeof node.metrics.mem_used === "number" &&
              typeof node.metrics.mem_total === "number" &&
              node.metrics.mem_total > 0
                ? (node.metrics.mem_used / node.metrics.mem_total) * 100
                : null;
            return (
              <li key={node.id} className="rounded-md border border-border-subtle bg-surface-raised p-2.5">
                <div className="flex items-center gap-2">
                  <StatusDot tone={toneFor(node.status)} pulse={node.status === "online"} />
                  <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-text">
                    {node.name}
                  </span>
                  <span className="shrink-0 text-[10px] uppercase tracking-wider text-subtle">
                    {node.status}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-subtle">CPU</span>
                      <span className="tabular text-muted">{formatPercent(cpu)}</span>
                    </div>
                    <Progress
                      value={cpu}
                      tone={usageLevel(cpu) === "critical" ? "critical" : usageLevel(cpu) === "warn" ? "warn" : "accent"}
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-subtle">RAM</span>
                      <span className="tabular text-muted">{formatPercent(memPercent)}</span>
                    </div>
                    <Progress
                      value={memPercent}
                      tone={usageLevel(memPercent) === "critical" ? "critical" : usageLevel(memPercent) === "warn" ? "warn" : "info"}
                      className="mt-1"
                    />
                  </div>
                </div>
                {typeof node.metrics.uptime === "number" && (
                  <p className="mt-1.5 text-[10px] text-subtle">
                    Up {formatDuration(node.metrics.uptime)}
                    {typeof node.metrics.mem_used === "number" &&
                      typeof node.metrics.mem_total === "number" &&
                      ` · ${formatBytes(node.metrics.mem_used)} / ${formatBytes(node.metrics.mem_total)}`}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </WidgetFrame>
  );
}

/* ------------------------------------------------------------------------- */
/* Guest table                                                                */
/* ------------------------------------------------------------------------- */

function ProxmoxGuestTable({ title, editing, onRemove, dragHandleProps }: WidgetProps) {
  const [tab, setTab] = React.useState<"vm" | "container">("vm");
  const { data, loading, error, refresh } = useResources(tab === "vm" ? "vm" : "container");
  const guests = data?.resources ?? [];

  return (
    <WidgetFrame
      title={title}
      subtitle="Virtual machines and containers"
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
      actions={
        <div className="flex items-center gap-0.5 rounded border border-border bg-surface p-0.5">
          {(["vm", "container"] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              className={`rounded px-1.5 py-0.5 text-[10px] transition-colors ${
                tab === value
                  ? "bg-accent-muted font-medium text-accent"
                  : "text-subtle hover:text-text"
              }`}
            >
              {value === "vm" ? "VMs" : "CTs"}
            </button>
          ))}
        </div>
      }
    >
      {error ? (
        <WidgetError message={error} onRetry={refresh} />
      ) : loading && !data ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
      ) : guests.length === 0 ? (
        <WidgetEmpty
          icon={<MonitorPlay className="h-6 w-6" />}
          title={`No ${tab === "vm" ? "virtual machines" : "containers"} reported`}
          description="Guests appear here once the Proxmox connection has collected them."
        />
      ) : (
        <div className="scrollbar-thin -mx-1 max-h-72 overflow-y-auto">
          <table className="w-full border-collapse text-[11px] tabular">
            <thead className="sticky top-0 bg-surface">
              <tr>
                <th className="px-2 py-1.5 text-left text-[10px] font-medium uppercase tracking-wider text-subtle">
                  Name
                </th>
                <th className="px-2 py-1.5 text-left text-[10px] font-medium uppercase tracking-wider text-subtle">
                  Status
                </th>
                <th className="px-2 py-1.5 text-right text-[10px] font-medium uppercase tracking-wider text-subtle">
                  CPU
                </th>
                <th className="px-2 py-1.5 text-right text-[10px] font-medium uppercase tracking-wider text-subtle">
                  RAM
                </th>
                <th className="hidden px-2 py-1.5 text-right text-[10px] font-medium uppercase tracking-wider text-subtle sm:table-cell">
                  Uptime
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {guests.map((guest) => {
                const cpu = typeof guest.metrics.cpu === "number" ? guest.metrics.cpu * 100 : null;
                const memPercent =
                  typeof guest.metrics.mem_used === "number" &&
                  typeof guest.metrics.mem_total === "number" &&
                  guest.metrics.mem_total > 0
                    ? (guest.metrics.mem_used / guest.metrics.mem_total) * 100
                    : null;
                return (
                  <tr key={guest.id} className="border-b border-border-subtle last:border-0">
                    <td className="px-2 py-1.5">
                      <div className="flex items-center gap-1.5">
                        <StatusDot tone={toneFor(guest.status)} />
                        <span className="truncate text-text">{guest.name}</span>
                      </div>
                      <span className="text-[9px] text-subtle">{guest.scopeId}</span>
                    </td>
                    <td className="px-2 py-1.5 capitalize text-muted">{guest.status}</td>
                    <td className="px-2 py-1.5 text-right text-muted">{formatPercent(cpu)}</td>
                    <td className="px-2 py-1.5 text-right text-muted">
                      {formatPercent(memPercent)}
                    </td>
                    <td className="hidden px-2 py-1.5 text-right text-muted sm:table-cell">
                      {typeof guest.metrics.uptime === "number" && guest.status === "running"
                        ? formatDuration(guest.metrics.uptime)
                        : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </WidgetFrame>
  );
}

/* ------------------------------------------------------------------------- */
/* Storage                                                                    */
/* ------------------------------------------------------------------------- */

function ProxmoxStorageUsage({ title, editing, onRemove, dragHandleProps }: WidgetProps) {
  const { data, loading, error, refresh } = useResources("storage");
  const storages = data?.resources ?? [];

  return (
    <WidgetFrame
      title={title}
      subtitle="Pool capacity and usage"
      editing={editing}
      onRemove={onRemove}
      dragHandleProps={dragHandleProps}
    >
      {error ? (
        <WidgetError message={error} onRetry={refresh} />
      ) : loading && !data ? (
        <Skeleton className="h-24 w-full" />
      ) : storages.length === 0 ? (
        <WidgetEmpty
          icon={<HardDrive className="h-6 w-6" />}
          title="No storage pools reported"
          description="Storage appears here once the Proxmox connection has collected it."
        />
      ) : (
        <ul className="space-y-2.5">
          {storages.map((storage) => {
            const percent =
              typeof storage.metrics.disk_usage_percent === "number"
                ? storage.metrics.disk_usage_percent
                : typeof storage.metrics.disk_used === "number" &&
                    typeof storage.metrics.disk_total === "number" &&
                    storage.metrics.disk_total > 0
                  ? (storage.metrics.disk_used / storage.metrics.disk_total) * 100
                  : null;
            const type =
              typeof storage.details.type === "string" ? storage.details.type : undefined;
            return (
              <li key={storage.id}>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[11px] font-medium text-text">
                      {storage.name}
                    </span>
                    {type && (
                      <span className="shrink-0 rounded border border-border bg-surface-hover px-1 py-px text-[9px] uppercase text-subtle">
                        {type}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-[10px] tabular text-muted">
                    {formatPercent(percent)}
                  </span>
                </div>
                <Progress
                  value={percent}
                  tone={usageLevel(percent) === "critical" ? "critical" : usageLevel(percent) === "warn" ? "warn" : "ok"}
                  className="mt-1"
                />
                <p className="mt-1 text-[10px] text-subtle">
                  {formatBytes(storage.metrics.disk_used)} used
                  {typeof storage.metrics.disk_total === "number" &&
                    ` of ${formatBytes(storage.metrics.disk_total)}`}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </WidgetFrame>
  );
}

export const proxmoxWidgetRenderers: Record<string, ModuleWidgetComponent> = {
  "proxmox.node-summary": ProxmoxNodeSummary,
  "proxmox.guest-table": ProxmoxGuestTable,
  "proxmox.storage-usage": ProxmoxStorageUsage,
};
