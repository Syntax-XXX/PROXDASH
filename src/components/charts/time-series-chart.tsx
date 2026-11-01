"use client";

import * as React from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatMetric } from "@/lib/utils/format";
import { getTimeRange, type TimeRangeId } from "@/lib/metrics/ranges";
import { Skeleton } from "@/components/ui/progress";

/**
 * Time-series chart.
 *
 * One component renders any normalized metric, because the metric catalog
 * declares how a value is formatted. Colours come from the design-system chart
 * tokens, so charts follow the active theme automatically.
 */

export interface ChartSeries {
  key: string;
  label: string;
  colorIndex?: number;
}

export interface ChartPoint {
  t: number;
  [key: string]: number;
}

const CHART_COLORS = [
  "hsl(var(--chart-1))",
  "hsl(var(--chart-2))",
  "hsl(var(--chart-3))",
  "hsl(var(--chart-4))",
  "hsl(var(--chart-5))",
  "hsl(var(--chart-6))",
];

function colorFor(index: number): string {
  return CHART_COLORS[index % CHART_COLORS.length];
}

function formatTick(t: number, range: TimeRangeId): string {
  const date = new Date(t);
  const rangeSeconds = getTimeRange(range).seconds;
  if (rangeSeconds <= 3600) {
    return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }
  if (rangeSeconds <= 86400) {
    return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function TimeSeriesChart({
  data,
  series,
  metric,
  range,
  height = 180,
  variant = "area",
  loading = false,
  emptyMessage = "No samples in this range yet.",
  showGrid = true,
  threshold,
  yDomain,
  yFormatter,
}: {
  data: ChartPoint[];
  series: ChartSeries[];
  /** Metric name used to format values; omit when `yFormatter` is supplied. */
  metric?: string;
  range: TimeRangeId;
  height?: number;
  variant?: "area" | "line";
  loading?: boolean;
  emptyMessage?: string;
  showGrid?: boolean;
  /** Optional reference line, e.g. an alert threshold. */
  threshold?: number;
  yDomain?: [number | "auto", number | "auto"];
  yFormatter?: (value: number) => string;
}) {
  const formatValue = React.useCallback(
    (value: number) => (yFormatter ? yFormatter(value) : formatMetric(metric ?? "", value)),
    [metric, yFormatter],
  );

  if (loading) {
    return <Skeleton style={{ height }} className="w-full" />;
  }

  if (data.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded-md border border-dashed border-border text-xs text-subtle"
        style={{ height }}
      >
        {emptyMessage}
      </div>
    );
  }

  const gridStroke = "hsl(var(--border))";
  const axisStroke = "hsl(var(--text-subtle))";

  const shared = {
    data,
    margin: { top: 6, right: 6, bottom: 0, left: 0 },
  };

  return (
    <ResponsiveContainer width="100%" height={height}>
      {variant === "area" ? (
        <AreaChart {...shared}>
          <defs>
            {series.map((s, index) => (
              <linearGradient
                key={s.key}
                id={`grad-${s.key}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={colorFor(s.colorIndex ?? index)} stopOpacity={0.32} />
                <stop offset="100%" stopColor={colorFor(s.colorIndex ?? index)} stopOpacity={0.02} />
              </linearGradient>
            ))}
          </defs>
          {showGrid && <CartesianGrid stroke={gridStroke} strokeDasharray="2 4" vertical={false} />}
          <XAxis
            dataKey="t"
            type="number"
            domain={["dataMin", "dataMax"]}
            scale="time"
            tickFormatter={(v: number) => formatTick(v, range)}
            stroke={axisStroke}
            fontSize={10}
            tickLine={false}
            axisLine={false}
            minTickGap={40}
          />
          <YAxis
            stroke={axisStroke}
            fontSize={10}
            tickLine={false}
            axisLine={false}
            width={52}
            domain={yDomain ?? ["auto", "auto"]}
            tickFormatter={formatValue}
          />
          <Tooltip content={<ChartTooltip formatValue={formatValue} range={range} />} />
          {threshold !== undefined && (
            <ReferenceLine
              y={threshold}
              stroke="hsl(var(--danger))"
              strokeDasharray="3 3"
              strokeOpacity={0.7}
            />
          )}
          {series.map((s, index) => (
            <Area
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={colorFor(s.colorIndex ?? index)}
              strokeWidth={1.75}
              fill={`url(#grad-${s.key})`}
              dot={false}
              isAnimationActive={false}
              connectNulls
            />
          ))}
        </AreaChart>
      ) : (
        <LineChart {...shared}>
          {showGrid && <CartesianGrid stroke={gridStroke} strokeDasharray="2 4" vertical={false} />}
          <XAxis
            dataKey="t"
            type="number"
            domain={["dataMin", "dataMax"]}
            scale="time"
            tickFormatter={(v: number) => formatTick(v, range)}
            stroke={axisStroke}
            fontSize={10}
            tickLine={false}
            axisLine={false}
            minTickGap={40}
          />
          <YAxis
            stroke={axisStroke}
            fontSize={10}
            tickLine={false}
            axisLine={false}
            width={52}
            domain={yDomain ?? ["auto", "auto"]}
            tickFormatter={formatValue}
          />
          <Tooltip content={<ChartTooltip formatValue={formatValue} range={range} />} />
          {threshold !== undefined && (
            <ReferenceLine
              y={threshold}
              stroke="hsl(var(--danger))"
              strokeDasharray="3 3"
              strokeOpacity={0.7}
            />
          )}
          {series.map((s, index) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={colorFor(s.colorIndex ?? index)}
              strokeWidth={1.75}
              dot={false}
              isAnimationActive={false}
              connectNulls
            />
          ))}
        </LineChart>
      )}
    </ResponsiveContainer>
  );
}

interface TooltipEntry {
  name?: string;
  value?: number;
  color?: string;
  dataKey?: string | number;
}

function ChartTooltip({
  active,
  payload,
  label,
  formatValue,
  range,
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: number;
  formatValue: (value: number) => string;
  range: TimeRangeId;
}) {
  if (!active || !payload || payload.length === 0 || label === undefined) return null;
  const date = new Date(label);
  const rangeSeconds = getTimeRange(range).seconds;
  const stamp =
    rangeSeconds <= 86400
      ? date.toLocaleTimeString(undefined, {
          hour: "2-digit",
          minute: "2-digit",
          second: rangeSeconds <= 3600 ? "2-digit" : undefined,
        })
      : date.toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });

  return (
    <div className="rounded-md border border-border-strong bg-surface-overlay px-2.5 py-2 shadow-popover">
      <p className="mb-1 text-[10px] font-medium text-subtle">{stamp}</p>
      <div className="space-y-0.5">
        {payload.map((entry) => (
          <div key={String(entry.dataKey)} className="flex items-center gap-2 text-[11px]">
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: entry.color }}
            />
            <span className="text-muted">{entry.name}</span>
            <span className="ml-auto font-medium tabular text-text">
              {typeof entry.value === "number" ? formatValue(entry.value) : "—"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Sparkline: a compact, axis-free trend for stat tiles and table rows.
 * Rendered as raw SVG to keep dense tables cheap.
 */
export function Sparkline({
  values,
  width = 96,
  height = 28,
  colorIndex = 0,
  className,
  fill = true,
}: {
  values: number[];
  width?: number;
  height?: number;
  colorIndex?: number;
  className?: string;
  fill?: boolean;
}) {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length < 2) {
    return <div className={className} style={{ width, height }} />;
  }

  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const span = max - min || 1;
  const step = width / (finite.length - 1);
  const points = finite.map((v, i) => {
    const x = i * step;
    const y = height - ((v - min) / span) * (height - 4) - 2;
    return [x, y] as const;
  });

  const line = points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${width},${height} L0,${height} Z`;
  const stroke = colorFor(colorIndex);
  const gradientId = `spark-${colorIndex}-${finite.length}-${Math.round(min)}`;

  return (
    <svg width={width} height={height} className={className} aria-hidden="true">
      {fill && (
        <>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={stroke} stopOpacity={0.3} />
              <stop offset="100%" stopColor={stroke} stopOpacity={0} />
            </linearGradient>
          </defs>
          <path d={area} fill={`url(#${gradientId})`} />
        </>
      )}
      <path d={line} fill="none" stroke={stroke} strokeWidth={1.5} strokeLinecap="round" />
    </svg>
  );
}
