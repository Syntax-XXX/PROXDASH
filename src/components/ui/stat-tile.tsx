"use client";

import * as React from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { Card } from "@/components/ui/card";
import { Gauge } from "@/components/ui/progress";
import { Sparkline } from "@/components/charts/time-series-chart";
import { usageLevel } from "@/lib/utils/format";

/**
 * Stat tile.
 *
 * The most repeated element in the product. Layout: label, big value, optional
 * secondary line, and either a gauge, a sparkline, or a distribution bar. All
 * numbers use tabular figures so tiles align in a grid.
 */

export function StatTile({
  label,
  value,
  secondary,
  icon,
  tone = "accent",
  trend,
  sparkline,
  gaugePercent,
  loading = false,
  hint,
}: {
  label: string;
  value: React.ReactNode;
  secondary?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: "accent" | "ok" | "warn" | "critical" | "info" | "neutral";
  trend?: { direction: "up" | "down" | "flat"; label: string; positive?: boolean };
  sparkline?: number[];
  gaugePercent?: number | null;
  loading?: boolean;
  hint?: string;
}) {
  const toneText = {
    accent: "text-accent",
    ok: "text-success",
    warn: "text-warning",
    critical: "text-danger",
    info: "text-info",
    neutral: "text-muted",
  }[tone];

  if (loading) {
    return (
      <Card className="p-4">
        <div className="animate-pulse-subtle space-y-3">
          <div className="h-3 w-20 rounded bg-surface-hover" />
          <div className="h-7 w-24 rounded bg-surface-hover" />
          <div className="h-2 w-full rounded bg-surface-hover" />
        </div>
      </Card>
    );
  }

  return (
    <Card className="group relative overflow-hidden p-4 transition-colors duration-200 hover:border-border-strong">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {icon && <span className={cn("shrink-0", toneText)}>{icon}</span>}
            <p className="truncate text-[11px] font-medium uppercase tracking-wider text-subtle">
              {label}
            </p>
          </div>
          <p className="mt-2 text-2xl font-semibold leading-none tracking-tight tabular text-text">
            {value}
          </p>
          {(secondary || trend) && (
            <div className="mt-1.5 flex items-center gap-2">
              {trend && (
                <span
                  className={cn(
                    "flex items-center gap-0.5 text-[11px] font-medium",
                    trend.positive === false
                      ? "text-danger"
                      : trend.direction === "flat"
                        ? "text-subtle"
                        : "text-success",
                  )}
                >
                  {trend.direction === "up" && <ArrowUpRight className="h-3 w-3" />}
                  {trend.direction === "down" && <ArrowDownRight className="h-3 w-3" />}
                  {trend.direction === "flat" && <Minus className="h-3 w-3" />}
                  {trend.label}
                </span>
              )}
              {secondary && (
                <span className="truncate text-[11px] text-subtle">{secondary}</span>
              )}
            </div>
          )}
        </div>

        {gaugePercent !== undefined ? (
          <Gauge
            value={gaugePercent}
            size={52}
            strokeWidth={4}
            tone={
              usageLevel(gaugePercent) === "critical"
                ? "critical"
                : usageLevel(gaugePercent) === "warn"
                  ? "warn"
                  : tone === "neutral"
                    ? "accent"
                    : (tone as "accent" | "ok" | "info")
            }
          />
        ) : sparkline && sparkline.length > 1 ? (
          <Sparkline values={sparkline} width={80} height={36} />
        ) : null}
      </div>

      {hint && (
        <p className="mt-3 border-t border-border-subtle pt-2 text-[10px] text-subtle">
          {hint}
        </p>
      )}
    </Card>
  );
}

/**
 * Horizontal distribution bar for a used/total pair, with the legend inline.
 * Used by storage and memory tiles where the split matters more than the trend.
 */
export function UsageBar({
  segments,
  className,
}: {
  segments: Array<{ label: string; value: number; color: string }>;
  className?: string;
}) {
  const total = segments.reduce((acc, s) => acc + s.value, 0);
  if (total <= 0) {
    return <div className={cn("h-1.5 w-full rounded-full bg-surface-hover", className)} />;
  }
  return (
    <div className={cn("flex h-1.5 w-full overflow-hidden rounded-full bg-surface-hover", className)}>
      {segments.map((segment) => (
        <div
          key={segment.label}
          style={{
            width: `${(segment.value / total) * 100}%`,
            backgroundColor: segment.color,
          }}
          title={`${segment.label}: ${((segment.value / total) * 100).toFixed(1)}%`}
        />
      ))}
    </div>
  );
}
