/**
 * Time-range definitions shared by the metrics engine, charts, and the API.
 *
 * The Proxmox RRD timeframes are coarser than these ranges (hour, day, week,
 * month), so the engine interpolates: it requests the closest upstream
 * timeframe and downsamples to the range. Ranges are the user-facing contract;
 * timeframes are an implementation detail of each integration.
 */

export interface TimeRange {
  id: TimeRangeId;
  label: string;
  shortLabel: string;
  seconds: number;
  /** Target number of points to render, used to pick a bucket size. */
  points: number;
}

export type TimeRangeId = "15m" | "1h" | "6h" | "24h" | "7d" | "30d";

export const TIME_RANGES: readonly TimeRange[] = [
  { id: "15m", label: "Last 15 minutes", shortLabel: "15m", seconds: 900, points: 60 },
  { id: "1h", label: "Last hour", shortLabel: "1h", seconds: 3_600, points: 120 },
  { id: "6h", label: "Last 6 hours", shortLabel: "6h", seconds: 21_600, points: 180 },
  { id: "24h", label: "Last 24 hours", shortLabel: "24h", seconds: 86_400, points: 240 },
  { id: "7d", label: "Last 7 days", shortLabel: "7d", seconds: 604_800, points: 280 },
  { id: "30d", label: "Last 30 days", shortLabel: "30d", seconds: 2_592_000, points: 300 },
] as const;

export const DEFAULT_RANGE: TimeRangeId = "6h";

export function getTimeRange(id: string | null | undefined): TimeRange {
  return TIME_RANGES.find((r) => r.id === id) ?? TIME_RANGES[2];
}

export function isTimeRangeId(value: unknown): value is TimeRangeId {
  return typeof value === "string" && TIME_RANGES.some((r) => r.id === value);
}

/** Resolve a range id into an absolute window ending now. */
export function rangeWindow(id: TimeRangeId, now = new Date()): { from: Date; to: Date } {
  const range = getTimeRange(id);
  return { from: new Date(now.getTime() - range.seconds * 1000), to: now };
}

/**
 * Bucket width in seconds for a range, derived from the target point count so
 * the database returns roughly the number of rows the chart will draw.
 */
export function bucketSeconds(range: TimeRange): number {
  return Math.max(10, Math.ceil(range.seconds / range.points));
}
