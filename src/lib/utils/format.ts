import { metricMeta } from "@/lib/metrics/catalog";

/**
 * Display formatting for normalized metrics.
 *
 * Formatting lives here rather than in integrations so that a value reported by
 * Proxmox, Docker, or an SSH module renders identically. All functions are
 * pure and safe to use in both server and client components.
 */

const BYTE_UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];

/** Format a byte count with a binary-prefix unit and sensible precision. */
export function formatBytes(value: number | null | undefined, precision = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value === 0) return "0 B";
  const negative = value < 0;
  let n = Math.abs(value);
  let unit = 0;
  while (n >= 1024 && unit < BYTE_UNITS.length - 1) {
    n /= 1024;
    unit += 1;
  }
  const digits = unit === 0 ? 0 : n >= 100 ? 0 : n >= 10 ? Math.min(precision, 1) : precision;
  return `${negative ? "-" : ""}${n.toFixed(digits)} ${BYTE_UNITS[unit]}`;
}

/** Byte-per-second throughput, used for network and disk I/O. */
export function formatRate(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${formatBytes(value, 1)}/s`;
}

export function formatPercent(
  value: number | null | undefined,
  precision = 1,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toFixed(precision)}%`;
}

export function formatNumber(
  value: number | null | undefined,
  precision = 2,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString(undefined, {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}

export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString();
}

/** Compact human duration, e.g. `12d 4h`, `3h 20m`, `45s`. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) {
    return "—";
  }
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

/** Relative time for event feeds, e.g. `4m ago`. */
export function formatRelativeTime(input: Date | string | number): string {
  const date = input instanceof Date ? input : new Date(input);
  const diffMs = Date.now() - date.getTime();
  const future = diffMs < 0;
  const s = Math.floor(Math.abs(diffMs) / 1000);
  const render = (n: number, unit: string) =>
    future ? `in ${n}${unit}` : `${n}${unit} ago`;
  if (s < 5) return future ? "in a moment" : "just now";
  if (s < 60) return render(s, "s");
  const m = Math.floor(s / 60);
  if (m < 60) return render(m, "m");
  const h = Math.floor(m / 60);
  if (h < 24) return render(h, "h");
  const d = Math.floor(h / 24);
  if (d < 30) return render(d, "d");
  const mo = Math.floor(d / 30);
  if (mo < 12) return render(mo, "mo");
  return render(Math.floor(mo / 12), "y");
}

export function formatDateTime(input: Date | string | number): string {
  const date = input instanceof Date ? input : new Date(input);
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/**
 * Render a stored metric value using its catalog metadata.
 *
 * Values are stored raw: `cpu` as a 0..1 fraction, bytes as bytes, and so on.
 * Interpretation is declared once in the metric catalog, which is why this
 * function needs no per-integration knowledge.
 */
export function formatMetric(metric: string, value: number | null | undefined): string {
  const meta = metricMeta(metric);
  switch (meta.format) {
    case "percent-fraction":
      return value === null || value === undefined
        ? "—"
        : formatPercent(value * 100, meta.precision ?? 1);
    case "percent":
      return formatPercent(value, meta.precision ?? 1);
    case "bytes":
      return formatBytes(value);
    case "rate-bytes":
      return formatRate(value);
    case "seconds":
      return formatDuration(value);
    case "celsius":
      return value === null || value === undefined
        ? "—"
        : `${value.toFixed(meta.precision ?? 1)}°C`;
    case "count":
      return formatCount(value);
    default:
      return formatNumber(value, meta.precision ?? 2);
  }
}

/** Percentage 0..100 for a ratio metric, for bars and gauges. */
export function ratioPercent(
  used: number | null | undefined,
  total: number | null | undefined,
): number | null {
  if (
    used === null ||
    used === undefined ||
    total === null ||
    total === undefined ||
    !Number.isFinite(used) ||
    !Number.isFinite(total) ||
    total <= 0
  ) {
    return null;
  }
  return Math.min(100, Math.max(0, (used / total) * 100));
}

/** Traffic-light band for a 0..100 percentage. */
export function usageLevel(percent: number | null): "ok" | "warn" | "critical" | "unknown" {
  if (percent === null) return "unknown";
  if (percent >= 90) return "critical";
  if (percent >= 75) return "warn";
  return "ok";
}

export function statusTone(
  status: string,
): "ok" | "warn" | "critical" | "neutral" {
  switch (status) {
    case "online":
    case "running":
    case "healthy":
      return "ok";
    case "degraded":
      return "warn";
    case "offline":
    case "stopped":
    case "unreachable":
    case "misconfigured":
      return "critical";
    default:
      return "neutral";
  }
}
