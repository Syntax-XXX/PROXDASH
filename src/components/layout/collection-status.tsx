"use client";

import * as React from "react";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { useLiveRefresh, useTicker } from "@/lib/hooks/use-api";
import { formatRelativeTime } from "@/lib/utils/format";

/**
 * Collection status indicator.
 *
 * Shows whether the live stream is connected and when data last arrived, plus
 * a manual refresh. It also asks the router to re-render server components
 * after each collection cycle so their data stays current.
 */
export function CollectionStatus() {
  const [lastUpdate, setLastUpdate] = React.useState<number | null>(null);
  const [manualBusy, setManualBusy] = React.useState(false);

  const refresh = React.useCallback(() => {
    setLastUpdate(Date.now());
    // Re-run server components so their data reflects the latest collection.
    const router = window as unknown as { __infraRouterRefresh?: () => void };
    router.__infraRouterRefresh?.();
  }, []);

  const { connected } = useLiveRefresh(refresh, { fallbackIntervalMs: 60_000 });
  useTicker(15_000);

  return (
    <div className="mb-4 flex items-center justify-end gap-3 text-[10px] text-subtle">
      <span className="flex items-center gap-1.5">
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            connected ? "bg-success animate-pulse-subtle" : "bg-neutral-status",
          )}
        />
        {connected ? "Live" : "Polling"}
      </span>
      <span>{lastUpdate ? `Updated ${formatRelativeTime(lastUpdate)}` : "Awaiting first cycle"}</span>
      <button
        type="button"
        onClick={async () => {
          setManualBusy(true);
          try {
            await fetch("/api/settings", { method: "POST" });
            refresh();
          } finally {
            setManualBusy(false);
          }
        }}
        disabled={manualBusy}
        className="flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-text disabled:opacity-50"
        aria-label="Collect metrics now"
      >
        <RefreshCw className={cn("h-3 w-3", manualBusy && "animate-spin")} />
        Collect now
      </button>
    </div>
  );
}
