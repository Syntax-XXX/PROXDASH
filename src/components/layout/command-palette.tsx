"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import {
  ArrowRight,
  Boxes,
  CornerDownLeft,
  LayoutDashboard,
  Loader2,
  Search,
  Server,
  Settings,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { resolveIcon } from "./nav";

/**
 * Global command palette.
 *
 * Searches navigation, monitored resources, and integrations in one place.
 * Navigation and static actions are matched locally for instant feedback;
 * resources are fetched from `/api/search` as the user types.
 */

export interface SearchResult {
  id: string;
  kind: "node" | "vm" | "container" | "storage" | "integration";
  label: string;
  description?: string;
  href: string;
}

export interface CommandPaletteProps {
  navItems: Array<{ href: string; label: string; icon: string; group: string }>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const KIND_ICON: Record<SearchResult["kind"], React.ReactNode> = {
  node: <Server className="h-3.5 w-3.5" />,
  vm: <LayoutDashboard className="h-3.5 w-3.5" />,
  container: <Boxes className="h-3.5 w-3.5" />,
  storage: <Boxes className="h-3.5 w-3.5" />,
  integration: <Settings className="h-3.5 w-3.5" />,
};

export function CommandPalette({ navItems, open, onOpenChange }: CommandPaletteProps) {
  const router = useRouter();
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<SearchResult[]>([]);
  const [loading, setLoading] = React.useState(false);

  // Debounced server search for monitored resources. Every state update is
  // deferred into the timer so none is written during the effect itself.
  React.useEffect(() => {
    const trimmed = query.trim();
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      if (trimmed.length < 2) {
        setResults([]);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error("search failed");
        const data = (await res.json()) as { results: SearchResult[] };
        setResults(data.results ?? []);
      } catch (err) {
        if ((err as Error).name !== "AbortError") setResults([]);
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  const go = React.useCallback(
    (href: string) => {
      onOpenChange(false);
      setQuery("");
      router.push(href);
    },
    [onOpenChange, router],
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center p-4 pt-[12vh]">
      <button
        type="button"
        className="absolute inset-0 bg-black/55 backdrop-blur-sm"
        onClick={() => onOpenChange(false)}
        aria-label="Close search"
      />
      <Command
        shouldFilter
        loop
        className="relative w-full max-w-xl animate-scale-in overflow-hidden rounded-xl border border-border-strong bg-surface-overlay shadow-popover"
        onKeyDown={(e) => {
          if (e.key === "Escape") onOpenChange(false);
        }}
      >
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="h-4 w-4 shrink-0 text-subtle" />
          <Command.Input
            autoFocus
            value={query}
            onValueChange={setQuery}
            placeholder="Search resources, pages, integrations…"
            className="h-11 w-full bg-transparent text-[13px] text-text placeholder:text-subtle focus:outline-none"
          />
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-subtle" />}
          <kbd className="hidden shrink-0 rounded border border-border bg-surface-hover px-1.5 py-0.5 font-mono text-[10px] text-subtle sm:block">
            ESC
          </kbd>
        </div>

        <Command.List className="scrollbar-thin max-h-[52vh] overflow-y-auto p-2">
          <Command.Empty className="px-3 py-8 text-center text-xs text-subtle">
            No results found.
          </Command.Empty>

          <PaletteGroup heading="Pages">
            {navItems.map((item) => {
              const Icon = resolveIcon(item.icon);
              return (
                <PaletteItem
                  key={`nav:${item.href}`}
                  value={`page ${item.label} ${item.href}`}
                  onSelect={() => go(item.href)}
                  icon={<Icon className="h-3.5 w-3.5" />}
                  label={item.label}
                  meta={item.group}
                />
              );
            })}
          </PaletteGroup>

          {results.length > 0 && (
            <PaletteGroup heading="Resources">
              {results.map((result) => (
                <PaletteItem
                  key={result.id}
                  value={`${result.kind} ${result.label} ${result.description ?? ""}`}
                  onSelect={() => go(result.href)}
                  icon={KIND_ICON[result.kind]}
                  label={result.label}
                  meta={result.description ?? result.kind}
                />
              ))}
            </PaletteGroup>
          )}

          <PaletteGroup heading="Actions">
            <PaletteItem
              value="action add integration connect"
              onSelect={() => go("/integrations/new")}
              icon={<ArrowRight className="h-3.5 w-3.5" />}
              label="Add integration"
              meta="action"
            />
            <PaletteItem
              value="action installed modules"
              onSelect={() => go("/integrations")}
              icon={<ArrowRight className="h-3.5 w-3.5" />}
              label="Installed modules"
              meta="action"
            />
            <PaletteItem
              value="action alerts"
              onSelect={() => go("/alerts")}
              icon={<ArrowRight className="h-3.5 w-3.5" />}
              label="View alerts"
              meta="action"
            />
            <PaletteItem
              value="action settings"
              onSelect={() => go("/settings")}
              icon={<ArrowRight className="h-3.5 w-3.5" />}
              label="Open settings"
              meta="action"
            />
          </PaletteGroup>
        </Command.List>

        <div className="flex items-center justify-between border-t border-border px-3 py-2 text-[10px] text-subtle">
          <span className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <kbd className="rounded border border-border bg-surface-hover px-1 py-0.5 font-mono">
                ↑
              </kbd>
              <kbd className="rounded border border-border bg-surface-hover px-1 py-0.5 font-mono">
                ↓
              </kbd>
              navigate
            </span>
            <span className="flex items-center gap-1">
              <CornerDownLeft className="h-3 w-3" /> open
            </span>
          </span>
          <span>{results.length > 0 ? `${results.length} resources` : "Type to search"}</span>
        </div>
      </Command>
    </div>
  );
}

function PaletteGroup({
  heading,
  children,
}: {
  heading: string;
  children: React.ReactNode;
}) {
  return (
    <Command.Group
      heading={heading}
      className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-widest [&_[cmdk-group-heading]]:text-subtle"
    >
      {children}
    </Command.Group>
  );
}

function PaletteItem({
  value,
  onSelect,
  icon,
  label,
  meta,
}: {
  value: string;
  onSelect: () => void;
  icon: React.ReactNode;
  label: string;
  meta?: string;
}) {
  return (
    <Command.Item
      value={value}
      onSelect={onSelect}
      className={cn(
        "flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-[13px] text-muted",
        "data-[selected=true]:bg-surface-hover data-[selected=true]:text-text",
      )}
    >
      <span className="text-subtle">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {meta && <span className="shrink-0 text-[10px] text-subtle">{meta}</span>}
    </Command.Item>
  );
}
