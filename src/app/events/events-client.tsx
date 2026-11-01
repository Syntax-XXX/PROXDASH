"use client";

import * as React from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, StatusDot, type Tone } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/progress";
import { useApi, useLiveRefresh } from "@/lib/hooks/use-api";
import { formatRelativeTime } from "@/lib/utils/format";

/**
 * Event feed.
 *
 * Events are produced by the core (auth, integration lifecycle, alert state
 * changes) and by integrations reporting their own notable conditions. The
 * fingerprint column collapses repeats, so a recurring failure appears once
 * with an updated timestamp rather than flooding the list.
 */

interface EventItem {
  id: string;
  severity: string;
  category: string;
  title: string;
  message: string | null;
  scopeId: string | null;
  integrationInstanceId: string | null;
  integrationName: string | null;
  moduleId: string | null;
  metadata: Record<string, unknown>;
  occurredAt: string;
}

const SEVERITY_TONE: Record<string, Tone> = {
  info: "info",
  warning: "warn",
  error: "critical",
  critical: "critical",
};

const TIME_WINDOWS = [
  { value: "1", label: "Last hour" },
  { value: "24", label: "Last 24 hours" },
  { value: "168", label: "Last 7 days" },
  { value: "", label: "All time" },
];

export function EventsClient({ instances }: { instances: Array<{ id: string; name: string }> }) {
  const [severity, setSeverity] = React.useState("all");
  const [category, setCategory] = React.useState("all");
  const [instance, setInstance] = React.useState("all");
  const [timeWindow, setTimeWindow] = React.useState("24");
  const [search, setSearch] = React.useState("");
  const [debounced, setDebounced] = React.useState("");

  React.useEffect(() => {
    const timer = globalThis.setTimeout(() => setDebounced(search), 250);
    return () => globalThis.clearTimeout(timer);
  }, [search]);

  const url = React.useMemo(() => {
    const params = new URLSearchParams({ limit: "200" });
    if (severity !== "all") params.set("severity", severity);
    if (category !== "all") params.set("category", category);
    if (instance !== "all") params.set("instance", instance);
    if (timeWindow) params.set("sinceHours", timeWindow);
    if (debounced) params.set("q", debounced);
    return `/api/events?${params.toString()}`;
  }, [severity, category, instance, timeWindow, debounced]);

  const { data, loading, error, refresh } = useApi<{ total: number; events: EventItem[] }>(url);
  const { connected } = useLiveRefresh(refresh, { fallbackIntervalMs: 45_000 });

  const events = data?.events ?? [];
  const hasFilters =
    severity !== "all" || category !== "all" || instance !== "all" || Boolean(search);

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search event titles and messages…"
            className="pl-8"
            aria-label="Search events"
          />
        </div>

        <Select
          value={severity}
          onChange={(e) => setSeverity(e.target.value)}
          aria-label="Filter by severity"
          className="w-32"
        >
          <option value="all">All severities</option>
          <option value="info">Info</option>
          <option value="warning">Warning</option>
          <option value="error">Error</option>
          <option value="critical">Critical</option>
        </Select>

        <Select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-label="Filter by category"
          className="w-32"
        >
          <option value="all">All categories</option>
          <option value="system">System</option>
          <option value="integration">Integration</option>
          <option value="resource">Resource</option>
          <option value="alert">Alert</option>
          <option value="auth">Auth</option>
        </Select>

        {instances.length > 1 && (
          <Select
            value={instance}
            onChange={(e) => setInstance(e.target.value)}
            aria-label="Filter by integration"
            className="w-40"
          >
            <option value="all">All integrations</option>
            {instances.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </Select>
        )}

        <Select
          value={timeWindow}
          onChange={(e) => setTimeWindow(e.target.value)}
          aria-label="Time window"
          className="w-36"
        >
          {TIME_WINDOWS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>

        {hasFilters && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch("");
              setSeverity("all");
              setCategory("all");
              setInstance("all");
            }}
          >
            <X className="h-3.5 w-3.5" />
            Clear
          </Button>
        )}
      </div>

      {error ? (
        <div className="px-4 py-10 text-center">
          <p className="text-[13px] font-medium text-danger">Could not load events</p>
          <p className="mt-1 text-[11px] text-subtle">{error}</p>
          <Button variant="secondary" size="sm" onClick={refresh} className="mt-3">
            Retry
          </Button>
        </div>
      ) : loading && !data ? (
        <div className="space-y-2 p-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : events.length === 0 ? (
        <div className="px-4 py-16 text-center">
          <p className="text-[13px] font-medium text-muted">No events in this window</p>
          <p className="mx-auto mt-1 max-w-md text-[11px] leading-relaxed text-subtle">
            Events are recorded when integrations fail or recover, when alerts fire or
            resolve, and when users sign in or change settings.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-border-subtle">
          {events.map((event) => (
            <li key={event.id} className="flex gap-3 px-4 py-2.5 transition-colors hover:bg-surface-hover">
              <span className="mt-1.5 shrink-0">
                <StatusDot tone={SEVERITY_TONE[event.severity] ?? "neutral"} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[12px] font-medium text-text">{event.title}</p>
                  <Badge tone={SEVERITY_TONE[event.severity] ?? "neutral"}>
                    {event.severity}
                  </Badge>
                  <span className="rounded border border-border bg-surface-hover px-1.5 py-px text-[9px] uppercase tracking-wide text-subtle">
                    {event.category}
                  </span>
                </div>
                {event.message && (
                  <p className="mt-1 text-[11px] leading-relaxed text-muted">{event.message}</p>
                )}
                <p className="mt-1 text-[10px] text-subtle">
                  {event.integrationName ? `${event.integrationName} · ` : ""}
                  {event.scopeId ? `${event.scopeId} · ` : ""}
                  {formatRelativeTime(event.occurredAt)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="flex items-center justify-between border-t border-border px-3 py-2 text-[10px] text-subtle">
        <span>
          {events.length} of {data?.total ?? 0} events
        </span>
        <span className="flex items-center gap-1.5">
          <span
            className={cn("h-1.5 w-1.5 rounded-full", connected ? "bg-success" : "bg-neutral-status")}
          />
          {connected ? "Live" : "Polling"}
        </span>
      </div>
    </Card>
  );
}
