import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api/handler";
import { alertCounts } from "@/lib/alerts/engine";
import { eventCounts } from "@/lib/events/service";
import { readSnapshots } from "@/lib/metrics/store";
import { enabledModuleIds, listEnabledInstances } from "@/lib/modules/integrations";
import { pollerStatus } from "@/lib/metrics/poller";
import { getLastTick } from "@/lib/metrics/live";
import { ratioPercent } from "@/lib/utils/format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Global status summary.
 *
 * A single call that powers the dashboard header tiles, the Global Status
 * page, and the sidebar health indicator. All values are computed from stored
 * data; nothing is estimated or fabricated.
 */
export const GET = withAuth({ permission: "dashboard:read" }, async () => {
  const [instances, moduleIds, alerts, events, snapshots, poller] = await Promise.all([
    listEnabledInstances(),
    enabledModuleIds(),
    alertCounts(),
    eventCounts(new Date(Date.now() - 24 * 3600 * 1000)),
    readSnapshots({ limit: 500 }),
    Promise.resolve(pollerStatus()),
  ]);

  const nodes = snapshots.rows.filter((r) => r.kind === "node" && r.scope_id !== "__integration__");
  const vms = snapshots.rows.filter((r) => r.kind === "vm");
  const containers = snapshots.rows.filter((r) => r.kind === "container");
  const storages = snapshots.rows.filter((r) => r.kind === "storage");

  const sumMetric = (
    rows: typeof snapshots.rows,
    metric: string,
  ): { used: number; total: number } =>
    rows.reduce(
      (acc, row) => {
        const used = row.metrics[metric === "cpu" ? "cpu" : metric];
        if (typeof used !== "number") return acc;
        if (metric === "cpu") {
          // CPU is a fraction per resource; weight each resource equally.
          acc.used += used;
          acc.total += 1;
          return acc;
        }
        const totalKey = metric === "mem_used" ? "mem_total" : "disk_total";
        const total = row.metrics[totalKey];
        acc.used += used;
        if (typeof total === "number") acc.total += total;
        return acc;
      },
      { used: 0, total: 0 },
    );

  const nodeCpu = sumMetric(nodes, "cpu");
  const nodeMem = sumMetric(nodes, "mem_used");
  const storage = sumMetric(storages, "disk_used");

  const latestNet = snapshots.rows.reduce(
    (acc, row) => {
      const netIn = row.metrics.net_in;
      const netOut = row.metrics.net_out;
      if (typeof netIn === "number") acc.in += netIn;
      if (typeof netOut === "number") acc.out += netOut;
      return acc;
    },
    { in: 0, out: 0 },
  );

  const healthyInstances = instances.filter((i) => i.health_status === "healthy").length;
  const failingInstances = instances.filter(
    (i) => i.health_status === "unreachable" || i.health_status === "misconfigured",
  ).length;

  return NextResponse.json({
    integrations: {
      total: instances.length,
      healthy: healthyInstances,
      failing: failingInstances,
      modulesEnabled: moduleIds.length,
      instances: instances.map((i) => ({
        id: i.id,
        name: i.name,
        moduleId: i.module_id,
        healthStatus: i.health_status,
        healthMessage: i.health_message,
        lastPolledAt: i.last_polled_at?.toISOString() ?? null,
      })),
    },
    resources: {
      nodes: nodes.length,
      nodesOnline: nodes.filter((n) => n.status === "online").length,
      nodesOffline: nodes.filter((n) => n.status !== "online").length,
      vms: vms.length,
      vmsRunning: vms.filter((v) => v.status === "running").length,
      containers: containers.length,
      containersRunning: containers.filter((c) => c.status === "running").length,
      storages: storages.length,
      storagesOnline: storages.filter((s) => s.status === "online").length,
    },
    usage: {
      cpuPercent: nodeCpu.total > 0 ? (nodeCpu.used / nodeCpu.total) * 100 : null,
      memPercent: ratioPercent(nodeMem.used, nodeMem.total),
      memUsed: nodeMem.used,
      memTotal: nodeMem.total,
      storagePercent: ratioPercent(storage.used, storage.total),
      storageUsed: storage.used,
      storageTotal: storage.total,
      netIn: latestNet.in,
      netOut: latestNet.out,
    },
    alerts: { ...alerts, bySeverity: alerts },
    events24h: events,
    poller: {
      running: poller.running,
      cycle: poller.cycle,
      lastTickAt: getLastTick()?.at ?? null,
      lastError: poller.lastError,
      lastDurationMs: poller.lastResult?.durationMs ?? null,
    },
  });
});
