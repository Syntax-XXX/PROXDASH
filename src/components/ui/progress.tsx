import * as React from "react";
import { cn } from "@/lib/utils/cn";

/**
 * Progress / usage meter.
 *
 * Used for CPU, memory, and storage utilisation. Colour follows the usage band
 * by default so a full disk reads as a problem at a glance, but can be pinned.
 */

export function Progress({
  value,
  tone = "accent",
  className,
  showTrack = true,
}: {
  /** 0..100. Values outside the range are clamped; null renders an empty track. */
  value: number | null | undefined;
  tone?: "accent" | "ok" | "warn" | "critical" | "info";
  className?: string;
  showTrack?: boolean;
}) {
  const pct = value === null || value === undefined ? 0 : Math.min(100, Math.max(0, value));
  const toneClass = {
    accent: "bg-accent",
    ok: "bg-success",
    warn: "bg-warning",
    critical: "bg-danger",
    info: "bg-info",
  }[tone];

  return (
    <div
      className={cn(
        "h-1.5 w-full overflow-hidden rounded-full",
        showTrack && "bg-surface-hover",
        className,
      )}
      role="progressbar"
      aria-valuenow={value ?? undefined}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={cn("h-full rounded-full transition-[width] duration-500 ease-out", toneClass)}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

/**
 * Ring gauge for compact stat tiles. Renders an SVG arc so it scales cleanly
 * and needs no charting dependency.
 */
export function Gauge({
  value,
  size = 56,
  strokeWidth = 5,
  tone = "accent",
  label,
  className,
}: {
  value: number | null | undefined;
  size?: number;
  strokeWidth?: number;
  tone?: "accent" | "ok" | "warn" | "critical" | "info";
  label?: string;
  className?: string;
}) {
  const pct = value === null || value === undefined ? 0 : Math.min(100, Math.max(0, value));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - pct / 100);
  const color = `hsl(var(--${
    tone === "ok" ? "success" : tone === "warn" ? "warning" : tone === "critical" ? "danger" : tone === "info" ? "info" : "accent"
  }))`;

  return (
    <div className={cn("relative inline-flex items-center justify-center", className)}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="hsl(var(--surface-hover))"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: "stroke-dashoffset 600ms cubic-bezier(0.16,1,0.3,1)" }}
        />
      </svg>
      <span className="absolute text-[11px] font-semibold tabular text-text">
        {label ?? `${pct.toFixed(0)}%`}
      </span>
    </div>
  );
}

/** Loading placeholder that matches card and table shapes. */
export function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("animate-pulse-subtle rounded-md bg-surface-hover", className)}
      {...props}
    />
  );
}
