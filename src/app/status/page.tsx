import type { Metadata } from "next";
import Link from "next/link";
import { Activity, AlertTriangle, Boxes, CheckCircle2, Server } from "lucide-react";
import { PageShell, requirePageUser } from "@/components/layout/page-shell";
import { Card } from "@/components/ui/card";
import { Badge, StatusDot } from "@/components/ui/badge";
import { StatTile } from "@/components/ui/stat-tile";
import { Progress } from "@/components/ui/progress";
import { alertCounts, listAlerts } from "@/lib/alerts/engine";
import { eventCounts } from "@/lib/events/service";
import { readSnapshots } from "@/lib/metrics/store";
import { listEnabledInstances, enabledModuleIds } from "@/lib/modules/integrations";
import { pollerStatus } from "@/lib/metrics/poller";
import { getLastTick } from "@/lib/metrics/live";
import {
  formatBytes,
  formatCount,
  formatPercent,
  formatRate,
  formatRelativeTime,
  ratioPercent,
  statusTone,
} from "@/lib/utils/format";

export const metadata: Metadata = { title: "Global status" };
export const dynamic = "force-dynamic";

/**
 * Global status.
 *
 * A server-rendered summary of everything the platform currently knows: each
 * connection, resource totals, aggregate utilisation, and recent problems.
 * Every figure is derived from stored data.
 */
export default async function StatusPage() {
  await requirePageUser();
  // One clock read for the whole render, so every relative label agrees.
  const now = new Date();
  const [instances, moduleIds, alerts, counts, events, snapshots, poller] =
    await Promise.all([
      listEnabledInstances(),
      enabledModuleIds(),
      listAlerts({ status: "firing", limit: 10 }),
      alertCounts(),
      eventCounts(new Date(now.getTime() - 24 * 3600 * 1000)),
      readSnapshots({ all: true }),
      Promise.resolve(pollerStatus()),
    ]);

  const rows = snapshots.rows;
  const nodes = rows.filter((r) => r.kind === "node" && r.scope_id !== "__integration__");
  const vms = rows.filter((r) => r.kind === "vm");
  const containers = rows.filter((r) => r.kind === "container");
  const storages = rows.filter((r) => r.kind === "storage");

  const cpuValues = nodes
    .map((n) => n.metrics.cpu)
    .filter((v): v is number => typeof v === "number");
  const cpuPercent =
    cpuValues.length > 0
      ? (cpuValues.reduce((a, b) => a + b, 0) / cpuValues.length) * 100
      : null;

  const memUsed = nodes.reduce((acc, n) => acc + (n.metrics.mem_used ?? 0), 0);
  const memTotal = nodes.reduce((acc, n) => acc + (n.metrics.mem_total ?? 0), 0);
  const storageUsed = storages.reduce((acc, s) => acc + (s.metrics.disk_used ?? 0), 0);
  const storageTotal = storages.reduce((acc, s) => acc + (s.metrics.disk_total ?? 0), 0);
  const netIn = rows.reduce((acc, r) => acc + (r.metrics.net_in ?? 0), 0);
  const netOut = rows.reduce((acc, r) => acc + (r.metrics.net_out ?? 0), 0);

  const failing = instances.filter(
    (i) => i.health_status === "unreachable" || i.health_status === "misconfigured",
  );
  const healthy = instances.filter((i) => i.health_status === "healthy");
  const lastTick = getLastTick();

  return (
    <PageShell
      title="Global status"
      description="Aggregate health across every connected infrastructure service."
    >
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile
            label="Connections"
            value={formatCount(instances.length)}
            icon={<Boxes className="h-3.5 w-3.5" />}
            secondary={`${healthy.length} healthy`}
            tone={failing.length > 0 ? "warn" : "ok"}
          />
          <StatTile
            label="Nodes"
            value={formatCount(nodes.length)}
            icon={<Server className="h-3.5 w-3.5" />}
            secondary={`${nodes.filter((n) => n.status === "online").length} online`}
          />
          <StatTile
            label="Guests"
            value={formatCount(vms.length + containers.length)}
            icon={<Activity className="h-3.5 w-3.5" />}
            secondary={`${vms.filter((v) => v.status === "running").length + containers.filter((c) => c.status === "running").length} running`}
          />
          <StatTile
            label="Firing alerts"
            value={formatCount(counts.firing)}
            icon={<AlertTriangle className="h-3.5 w-3.5" />}
            secondary={`${counts.critical} critical`}
            tone={counts.critical > 0 ? "critical" : counts.firing > 0 ? "warn" : "ok"}
          />
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-4">
            <h2 className="text-[12px] font-semibold text-text">Aggregate utilisation</h2>
            <div className="mt-4 space-y-4">
              <UtilisationRow
                label="Node CPU"
                percent={cpuPercent}
                detail={
                  cpuValues.length > 0
                    ? `mean across ${cpuValues.length} node${cpuValues.length === 1 ? "" : "s"}`
                    : "no node data"
                }
                tone="accent"
              />
              <UtilisationRow
                label="Node memory"
                percent={ratioPercent(memUsed, memTotal)}
                detail={`${formatBytes(memUsed)} of ${formatBytes(memTotal)}`}
                tone="info"
              />
              <UtilisationRow
                label="Storage"
                percent={ratioPercent(storageUsed, storageTotal)}
                detail={`${formatBytes(storageUsed)} of ${formatBytes(storageTotal)}`}
                tone="ok"
              />
              <div className="grid grid-cols-2 gap-3 border-t border-border-subtle pt-4">
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-subtle">Network in</p>
                  <p className="mt-1 text-lg font-semibold tabular text-text">
                    {formatRate(netIn)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-subtle">Network out</p>
                  <p className="mt-1 text-lg font-semibold tabular text-text">
                    {formatRate(netOut)}
                  </p>
                </div>
              </div>
            </div>
          </Card>

          <Card className="p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-[12px] font-semibold text-text">Connection health</h2>
              <span className="text-[10px] text-subtle">
                {lastTick ? `collected ${formatRelativeTime(lastTick.at)}` : "no cycle yet"}
              </span>
            </div>

            {instances.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-[12px] font-medium text-muted">No integrations installed</p>
                <p className="mx-auto mt-1 max-w-sm text-[11px] leading-relaxed text-subtle">
                  The core runs without integrations.{" "}
                  <Link href="/integrations/new" className="text-accent hover:underline">
                    Add one
                  </Link>{" "}
                  to start collecting metrics.
                </p>
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-border-subtle">
                {instances.map((instance) => {
                  const tone = statusTone(instance.health_status);
                  return (
                    <li key={instance.id} className="flex items-center gap-3 py-2.5">
                      <StatusDot
                        tone={tone === "ok" ? "ok" : tone === "critical" ? "critical" : "warn"}
                        pulse={tone === "ok"}
                      />
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/integrations/${instance.id}`}
                          className="truncate text-[12px] font-medium text-text hover:text-accent"
                        >
                          {instance.name}
                        </Link>
                        <p className="truncate text-[10px] text-subtle">
                          {instance.last_polled_at
                            ? `last collected ${formatRelativeTime(instance.last_polled_at)}`
                            : "awaiting first collection"}
                        </p>
                      </div>
                      <Badge
                        tone={
                          tone === "ok" ? "ok" : tone === "critical" ? "critical" : "warn"
                        }
                      >
                        {instance.health_status}
                      </Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="p-4">
            <h2 className="text-[12px] font-semibold text-text">Problems in the last 24 hours</h2>
            <ul className="mt-3 space-y-2 text-[11px]">
              <li className="flex items-center justify-between">
                <span className="text-subtle">Errors</span>
                <span className="font-medium tabular text-text">{events.error ?? 0}</span>
              </li>
              <li className="flex items-center justify-between">
                <span className="text-subtle">Warnings</span>
                <span className="font-medium tabular text-text">{events.warning ?? 0}</span>
              </li>
              <li className="flex items-center justify-between">
                <span className="text-subtle">Critical</span>
                <span className="font-medium tabular text-text">{events.critical ?? 0}</span>
              </li>
              <li className="flex items-center justify-between border-t border-border-subtle pt-2">
                <span className="text-subtle">Info</span>
                <span className="font-medium tabular text-text">{events.info ?? 0}</span>
              </li>
            </ul>
            <Link
              href="/events"
              className="mt-3 inline-block text-[11px] text-accent hover:underline"
            >
              View the event feed →
            </Link>
          </Card>

          <Card className="p-4">
            <h2 className="text-[12px] font-semibold text-text">Collection</h2>
            <ul className="mt-3 space-y-2 text-[11px]">
              <li className="flex items-center justify-between">
                <span className="text-subtle">Cycles completed</span>
                <span className="font-medium tabular text-text">{poller.cycle}</span>
              </li>
              <li className="flex items-center justify-between">
                <span className="text-subtle">Last duration</span>
                <span className="font-medium tabular text-text">
                  {poller.lastResult ? `${poller.lastResult.durationMs} ms` : "—"}
                </span>
              </li>
              <li className="flex items-center justify-between">
                <span className="text-subtle">Modules enabled</span>
                <span className="font-medium tabular text-text">{moduleIds.length}</span>
              </li>
              <li className="flex items-center justify-between">
                <span className="text-subtle">Resources tracked</span>
                <span className="font-medium tabular text-text">{rows.length}</span>
              </li>
            </ul>
          </Card>

          <Card className="p-4">
            <h2 className="text-[12px] font-semibold text-text">Active alerts</h2>
            {alerts.length === 0 ? (
              <div className="flex items-center gap-2 py-6 text-[11px] text-subtle">
                <CheckCircle2 className="h-4 w-4 text-success" />
                Nothing is firing.
              </div>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {alerts.slice(0, 5).map((alert) => (
                  <li key={alert.id}>
                    <div className="flex items-start gap-2">
                      <StatusDot
                        tone={alert.severity === "critical" ? "critical" : "warn"}
                        pulse
                      />
                      <div className="min-w-0">
                        <p className="truncate text-[11px] font-medium text-text">
                          {alert.title}
                        </p>
                        <p className="text-[10px] text-subtle">
                          {formatRelativeTime(alert.last_seen_at)}
                        </p>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <Link
              href="/alerts"
              className="mt-3 inline-block text-[11px] text-accent hover:underline"
            >
              Manage alerts →
            </Link>
          </Card>
        </div>

        {failing.length > 0 && (
          <Card className="border-warning/30 p-4">
            <h2 className="text-[12px] font-semibold text-warning">Needs attention</h2>
            <ul className="mt-3 space-y-2">
              {failing.map((instance) => (
                <li key={instance.id} className="flex items-start gap-2 text-[11px]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                  <div>
                    <Link
                      href={`/integrations/${instance.id}`}
                      className="font-medium text-text hover:text-accent"
                    >
                      {instance.name}
                    </Link>
                    <p className="text-subtle">
                      {instance.last_poll_error ??
                        instance.health_message ??
                        `Status: ${instance.health_status}`}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </PageShell>
  );
}

function UtilisationRow({
  label,
  percent,
  detail,
  tone,
}: {
  label: string;
  percent: number | null;
  detail: string;
  tone: "accent" | "ok" | "info";
}) {
  const resolved =
    percent !== null && percent >= 90 ? "critical" : percent !== null && percent >= 75 ? "warn" : tone;
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-[11px] text-muted">{label}</span>
        <span className="text-[11px] font-medium tabular text-text">
          {formatPercent(percent)}
        </span>
      </div>
      <Progress value={percent} tone={resolved} className="mt-1.5" />
      <p className="mt-1 text-[10px] text-subtle">{detail}</p>
    </div>
  );
}
