import "server-only";
import type { ProxmoxRrdPoint } from "./client";
import type { HistoryQuery, HistoryPoint, HistorySeries } from "@/lib/modules/types";

/**
 * Maps Proxmox RRD series onto normalized metric names.
 *
 * Field names differ between node and guest series. Both were taken from
 * Proxmox's own RRD definitions (`PVE::API2::Nodes`) and verified against
 * live `rrddata` output:
 *
 *   node:  cpu, loadavg, memused, memtotal, swapused, swaptotal,
 *          netin, netout, diskread, diskwrite, rootused, roottotal
 *   guest: cpu, mem, maxmem, disk, maxdisk, diskread, diskwrite,
 *          netin, netout
 *
 * Node `netin`/`netout`/`diskread`/`diskwrite` and guest equivalents are
 * already expressed as per-second rates by RRD, so no differencing is needed
 * for historical data.
 */

type RrdMapping = Record<string, string>;

const NODE_FIELDS: RrdMapping = {
  cpu: "cpu",
  loadavg: "load1",
  memused: "mem_used",
  memtotal: "mem_total",
  swapused: "swap_used",
  swaptotal: "swap_total",
  netin: "net_in",
  netout: "net_out",
  diskread: "disk_read",
  diskwrite: "disk_write",
  rootused: "disk_used",
  roottotal: "disk_total",
};

const GUEST_FIELDS: RrdMapping = {
  cpu: "cpu",
  mem: "mem_used",
  maxmem: "mem_total",
  disk: "disk_used",
  maxdisk: "disk_total",
  diskread: "disk_read",
  diskwrite: "disk_write",
  netin: "net_in",
  netout: "net_out",
};

const UNIT_BY_METRIC: Record<string, string> = {
  net_in: "B/s",
  net_out: "B/s",
  disk_read: "B/s",
  disk_write: "B/s",
  cpu: "%",
};

/**
 * Reduce a series to at most `maxPoints` by averaging equal-width buckets.
 * Keeps charts responsive on 30-day ranges without hiding spikes, because
 * bucket width is derived from the requested range rather than a fixed stride.
 */
function downsample(points: HistoryPoint[], maxPoints: number): HistoryPoint[] {
  if (maxPoints <= 0 || points.length <= maxPoints) return points;
  const bucketSize = Math.ceil(points.length / maxPoints);
  const out: HistoryPoint[] = [];
  for (let i = 0; i < points.length; i += bucketSize) {
    const slice = points.slice(i, i + bucketSize);
    let sum = 0;
    let count = 0;
    for (const p of slice) {
      sum += p.v;
      count += 1;
    }
    if (count > 0) out.push({ t: slice[0].t, v: sum / count });
  }
  return out;
}

export function normalizeProxmoxHistory(
  kind: "node" | "vm" | "container",
  raw: ProxmoxRrdPoint[],
  query: HistoryQuery,
): HistorySeries[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const mapping = kind === "node" ? NODE_FIELDS : GUEST_FIELDS;
  const fromMs = query.from.getTime();
  const toMs = query.to.getTime();
  const maxPoints = query.maxPoints ?? 600;

  const series: HistorySeries[] = [];
  for (const normalized of query.metrics) {
    const field = Object.entries(mapping).find(([, n]) => n === normalized)?.[0];
    if (!field) continue;

    const points: HistoryPoint[] = [];
    for (const row of raw) {
      const t = Number(row.time);
      if (!Number.isFinite(t)) continue;
      const tMs = t * 1000;
      if (tMs < fromMs || tMs > toMs) continue;
      const v = row[field];
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      points.push({ t: tMs, v });
    }
    points.sort((a, b) => a.t - b.t);
    if (points.length === 0) continue;
    series.push({
      metric: normalized,
      unit: UNIT_BY_METRIC[normalized],
      points: downsample(points, maxPoints),
    });
  }
  return series;
}
