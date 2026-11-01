"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils/cn";
import { useToast } from "@/components/ui/toast";

/**
 * Module enable/disable switch.
 *
 * Disabling a module stops collection for all of its connections but keeps the
 * stored configuration, so re-enabling restores the previous state.
 */
export function ModuleToggle({
  moduleId,
  enabled,
}: {
  moduleId: string;
  enabled: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  // `pending` holds an optimistic value while a request is in flight. Once the
  // request settles, the server-provided prop is authoritative again.
  const [pending, setPending] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  const value = pending ?? enabled;

  const toggle = async () => {
    const next = !value;
    setBusy(true);
    setPending(next);
    try {
      const res = await fetch(`/api/modules/${encodeURIComponent(moduleId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Could not update the module.");
      }
      toast({
        title: `${moduleId} ${next ? "enabled" : "disabled"}`,
        tone: next ? "success" : "info",
      });
      router.refresh();
    } catch (err) {
      setPending(null);
      toast({
        title: "Update failed",
        description: err instanceof Error ? err.message : undefined,
        tone: "error",
      });
    } finally {
      setBusy(false);
      setPending(null);
    }
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      aria-label={`${value ? "Disable" : "Enable"} ${moduleId}`}
      onClick={toggle}
      disabled={busy}
      className={cn(
        "relative h-5 w-9 shrink-0 rounded-full transition-colors duration-200 disabled:opacity-50",
        value ? "bg-accent" : "bg-surface-hover border border-border",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200",
          value ? "translate-x-[18px]" : "translate-x-0.5",
        )}
      />
    </button>
  );
}
