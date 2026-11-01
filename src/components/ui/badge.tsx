import * as React from "react";
import { cn } from "@/lib/utils/cn";

export type Tone = "neutral" | "accent" | "ok" | "warn" | "critical" | "info";

const TONE_CLASSES: Record<Tone, string> = {
  neutral: "border-border bg-surface-hover text-muted",
  accent: "border-accent/30 bg-accent-muted text-accent",
  ok: "border-success/25 bg-success/12 text-success",
  warn: "border-warning/25 bg-warning/12 text-warning",
  critical: "border-danger/25 bg-danger/12 text-danger",
  info: "border-info/25 bg-info/12 text-info",
};

const DOT_CLASSES: Record<Tone, string> = {
  neutral: "bg-neutral-status",
  accent: "bg-accent",
  ok: "bg-success",
  warn: "bg-warning",
  critical: "bg-danger",
  info: "bg-info",
};

export function Badge({
  tone = "neutral",
  className,
  ...props
}: React.ComponentProps<"span"> & { tone?: Tone }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium leading-5",
        TONE_CLASSES[tone],
        className,
      )}
      {...props}
    />
  );
}

/**
 * Status indicator dot. `pulse` animates for live/in-progress states so the
 * dashboard reads as real-time without being distracting.
 */
export function StatusDot({
  tone = "neutral",
  pulse = false,
  className,
  label,
}: {
  tone?: Tone;
  pulse?: boolean;
  className?: string;
  label?: string;
}) {
  return (
    <span className={cn("relative inline-flex h-2 w-2 shrink-0", className)}>
      {pulse && (
        <span
          className={cn(
            "absolute inline-flex h-full w-full rounded-full opacity-60 animate-pulse-subtle",
            DOT_CLASSES[tone],
          )}
        />
      )}
      <span
        className={cn("relative inline-flex h-2 w-2 rounded-full", DOT_CLASSES[tone])}
        role={label ? "img" : undefined}
        aria-label={label}
      />
    </span>
  );
}

export function StatusBadge({
  status,
  tone,
  pulse,
  className,
}: {
  status: string;
  tone: Tone;
  pulse?: boolean;
  className?: string;
}) {
  return (
    <Badge tone={tone} className={className}>
      <StatusDot tone={tone} pulse={pulse} />
      <span className="capitalize">{status}</span>
    </Badge>
  );
}

/** Small keyboard-hint chip, used in the command palette and menus. */
export function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-surface-hover px-1.5 font-mono text-[10px] font-medium text-muted",
        className,
      )}
      {...props}
    />
  );
}
