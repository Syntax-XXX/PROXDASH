/**
 * Metric name catalog.
 *
 * Normalized metric names are the contract between integrations, charts,
 * widgets, and alert rules. A module reports `cpu` and `mem_used`; the core
 * never learns what the upstream vendor calls those values.
 */

import type { ResourceKind } from "@/lib/modules/types";

export const METRIC_NAMES = [
  // Compute
  "cpu",
  "cpu_cores",
  "load1",
  "load5",
  "load15",
  // Memory
  "mem_used",
  "mem_total",
  "mem_free",
  "mem_available",
  "swap_used",
  "swap_total",
  // Storage / disks
  "disk_used",
  "disk_total",
  "disk_free",
  "disk_read",
  "disk_write",
  "disk_usage_percent",
  // Network
  "net_in",
  "net_out",
  // Lifecycle
  "uptime",
  "guest_count",
  "running_count",
  // Generic service-level metrics, usable by any HTTP/API integration.
  "response_latency",
  "http_status",
  "temperature",
] as const;

export type MetricName = (typeof METRIC_NAMES)[number];

/**
 * Display metadata. `percent-fraction` metrics arrive from the upstream API as
 * 0..1 and are rendered as percentages; this is declared here once rather than
 * in every integration.
 */
export interface MetricMeta {
  label: string;
  unit: string;
  /** How the raw stored value should be interpreted. */
  format: "percent-fraction" | "percent" | "bytes" | "rate-bytes" | "count" | "seconds" | "celsius" | "number";
  /** Whether a larger value is worse, used for alert defaults and coloring. */
  higherIsWorse?: boolean;
  precision?: number;
  /** Which resource kinds normally report this metric. */
  kinds?: ResourceKind[];
  /** Grouping used by the metric picker and the alert rule editor. */
  category?: "compute" | "memory" | "storage" | "network" | "lifecycle" | "thermal";
  description?: string;
  /** Default thresholds offered when creating an alert rule. */
  suggestedThresholds?: { warning: number; critical: number };
}

export const METRIC_META: Record<string, MetricMeta> = {
  cpu: { label: "CPU", unit: "%", format: "percent-fraction", higherIsWorse: true, precision: 1, category: "compute", kinds: ["node", "vm", "container"], description: "CPU utilisation across all cores.", suggestedThresholds: { warning: 80, critical: 92 } },
  cpu_cores: { label: "CPU cores", unit: "", format: "count", precision: 0, category: "compute", kinds: ["node", "vm", "container"] },
  load1: { label: "Load (1m)", unit: "", format: "number", higherIsWorse: true, precision: 2, category: "compute", kinds: ["node"] },
  load5: { label: "Load (5m)", unit: "", format: "number", higherIsWorse: true, precision: 2, category: "compute", kinds: ["node"] },
  load15: { label: "Load (15m)", unit: "", format: "number", higherIsWorse: true, precision: 2, category: "compute", kinds: ["node"] },
  mem_used: { label: "Memory used", unit: "B", format: "bytes", higherIsWorse: true, category: "memory", kinds: ["node", "vm", "container"] },
  mem_total: { label: "Memory total", unit: "B", format: "bytes", category: "memory", kinds: ["node", "vm", "container"] },
  mem_free: { label: "Memory free", unit: "B", format: "bytes", category: "memory", kinds: ["node", "vm", "container"] },
  mem_available: { label: "Memory available", unit: "B", format: "bytes", category: "memory", kinds: ["node"] },
  swap_used: { label: "Swap used", unit: "B", format: "bytes", higherIsWorse: true, category: "memory", kinds: ["node"] },
  swap_total: { label: "Swap total", unit: "B", format: "bytes", category: "memory", kinds: ["node"] },
  disk_used: { label: "Disk used", unit: "B", format: "bytes", higherIsWorse: true, category: "storage", kinds: ["node", "storage"] },
  disk_total: { label: "Disk total", unit: "B", format: "bytes", category: "storage", kinds: ["node", "storage"] },
  disk_free: { label: "Disk free", unit: "B", format: "bytes", category: "storage", kinds: ["storage"] },
  disk_read: { label: "Disk read", unit: "B/s", format: "rate-bytes", category: "storage", kinds: ["node", "vm"] },
  disk_write: { label: "Disk write", unit: "B/s", format: "rate-bytes", category: "storage", kinds: ["node", "vm"] },
  disk_usage_percent: { label: "Disk usage", unit: "%", format: "percent", higherIsWorse: true, precision: 1, category: "storage", kinds: ["node", "storage"], description: "Percentage of capacity in use.", suggestedThresholds: { warning: 80, critical: 90 } },
  net_in: { label: "Network in", unit: "B/s", format: "rate-bytes", category: "network", kinds: ["node", "vm", "container"] },
  net_out: { label: "Network out", unit: "B/s", format: "rate-bytes", category: "network", kinds: ["node", "vm", "container"] },
  uptime: { label: "Uptime", unit: "s", format: "seconds", category: "lifecycle", kinds: ["node", "vm", "container"] },
  guest_count: { label: "Guests", unit: "", format: "count", precision: 0, category: "lifecycle", kinds: ["node"] },
  running_count: { label: "Running", unit: "", format: "count", precision: 0, category: "lifecycle", kinds: ["node"] },
  response_latency: { label: "Response latency", unit: "ms", format: "number", higherIsWorse: true, precision: 0, category: "compute", description: "Round-trip time of a request to the upstream service.", suggestedThresholds: { warning: 500, critical: 2000 } },
  http_status: { label: "HTTP status", unit: "", format: "count", precision: 0, category: "compute", description: "Status code returned by the most recent request." },
  temperature: { label: "Temperature", unit: "°C", format: "celsius", higherIsWorse: true, precision: 1, category: "thermal", kinds: ["node"], description: "Reported only when the upstream API exposes it." },
};

/** Catalog entries for the metric picker and the alert rule editor. */
export function metricCatalog(): Array<MetricMeta & { name: string }> {
  return Object.entries(METRIC_META)
    .map(([name, meta]) => ({ name, ...meta }))
    .sort((a, b) => (a.category ?? "").localeCompare(b.category ?? "") || a.label.localeCompare(b.label));
}

export function metricMeta(name: string): MetricMeta {
  return (
    METRIC_META[name] ?? {
      label: name.replace(/_/g, " "),
      unit: "",
      format: "number",
      precision: 2,
    }
  );
}

/** Ratio metrics are stored as a 0..1 fraction and shown as a percentage. */
export function ratioMetrics(): string[] {
  return Object.entries(METRIC_META)
    .filter(([, m]) => m.format === "percent-fraction")
    .map(([k]) => k);
}
