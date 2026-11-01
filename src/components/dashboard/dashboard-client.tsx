"use client";

import * as React from "react";
import { Check, Pencil, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { DashboardGrid } from "./dashboard-grid";
import { CORE_WIDGETS, type WidgetRuntime } from "./widget-catalog";
import type { DashboardLayout, DashboardWidget } from "@/lib/dashboards/service";
import type { ModuleWidgetComponent } from "@/lib/modules/widget-types";

/**
 * Dashboard container.
 *
 * Owns edit mode, the widget palette, and persistence. The widget runtime map
 * merges core widgets with the widgets contributed by enabled modules, so a
 * module's widgets appear in the same picker.
 */

export interface DashboardSummary {
  id: string;
  name: string;
  isDefault: boolean;
  layout: DashboardLayout;
  updatedAt: string;
}

export interface ModuleWidgetSummary {
  id: string;
  title: string;
  description?: string;
  defaultSize: { w: number; h: number };
  minSize?: { w: number; h: number };
  requiresCapabilities?: string[];
  /** Module that contributes the widget; rendered by the module widget host. */
  moduleId: string;
}

export function DashboardClient({
  dashboards,
  activeId,
  moduleWidgets,
  availableCapabilities,
}: {
  dashboards: DashboardSummary[];
  activeId: string;
  moduleWidgets: ModuleWidgetSummary[];
  availableCapabilities: string[];
}) {
  const { toast } = useToast();
  const active = dashboards.find((d) => d.id === activeId) ?? dashboards[0];
  const [currentId, setCurrentId] = React.useState(activeId);

  /**
   * The draft layout being edited. `key` names the dashboard the draft belongs
   * to; when the user switches dashboards the stale draft is discarded during
   * render rather than in an effect, so no frame shows the wrong layout.
   */
  const [draft, setDraft] = React.useState<{
    key: string;
    widgets: DashboardWidget[];
    name: string;
  }>(() => ({
    key: activeId,
    widgets: active?.layout.widgets ?? [],
    name: active?.name ?? "Overview",
  }));
  const [editing, setEditing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  const [pickerOpen, setPickerOpen] = React.useState(false);

  const selected = dashboards.find((d) => d.id === currentId) ?? active;
  const draftMatchesSelection = draft.key === currentId;
  const widgets = draftMatchesSelection ? draft.widgets : (selected?.layout.widgets ?? []);
  const name = draftMatchesSelection ? draft.name : (selected?.name ?? "Overview");

  const setWidgets = React.useCallback(
    (next: DashboardWidget[]) => {
      setDraft((prev) => ({ ...prev, key: currentId, widgets: next }));
      setDirty(true);
    },
    [currentId],
  );

  const setName = React.useCallback(
    (next: string) => {
      setDraft((prev) => ({ ...prev, key: currentId, name: next }));
      setDirty(true);
    },
    [currentId],
  );

  const selectDashboard = React.useCallback(
    (id: string) => {
      const next = dashboards.find((d) => d.id === id);
      setCurrentId(id);
      setDraft({ key: id, widgets: next?.layout.widgets ?? [], name: next?.name ?? "Overview" });
      setDirty(false);
      setEditing(false);
    },
    [dashboards],
  );

  const runtimes = React.useMemo(() => {
    const map = new Map<string, WidgetRuntime>();
    for (const widget of CORE_WIDGETS) {
      // Only offer a widget when its capability is present.
      const caps = widget.requiresCapabilities ?? [];
      if (caps.every((c) => availableCapabilities.includes(c))) {
        map.set(widget.id, widget);
      }
    }
    // Module widgets are rendered by the host component below.
    for (const widget of moduleWidgets) {
      const caps = widget.requiresCapabilities ?? [];
      if (!caps.every((c) => availableCapabilities.includes(c))) continue;
      map.set(widget.id, {
        id: widget.id,
        title: widget.title,
        description: widget.description ?? "",
        icon: null,
        defaultSize: widget.defaultSize,
        minSize: widget.minSize ?? { w: 3, h: 3 },
        render: (props) => (
          <ModuleWidgetHost
            widgetId={widget.id}
            title={props.title}
            editing={props.editing}
            onRemove={props.onRemove}
            dragHandleProps={props.dragHandleProps}
            config={props.config}
          />
        ),
      });
    }
    return map;
  }, [moduleWidgets, availableCapabilities]);

  const update = (next: DashboardWidget[]) => {
    setWidgets(next);
    setDirty(true);
  };

  const addWidget = (runtime: WidgetRuntime) => {
    const id = `${runtime.id}-${Math.random().toString(36).slice(2, 8)}`;
    // Place the new widget on its own row below everything else.
    const maxY = widgets.reduce((acc, w) => Math.max(acc, w.y + w.h), 0);
    update([
      ...widgets,
      {
        id,
        type: runtime.id,
        title: runtime.title,
        w: runtime.defaultSize.w,
        h: runtime.defaultSize.h,
        x: 0,
        y: maxY,
        config: defaultConfigFor(runtime.id),
      },
    ]);
    setPickerOpen(false);
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/dashboards/${currentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          layout: { columns: 12, widgets },
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Could not save the layout.");
      }
      setDirty(false);
      setEditing(false);
      toast({ title: "Layout saved", tone: "success" });
    } catch (err) {
      toast({
        title: "Save failed",
        description: err instanceof Error ? err.message : undefined,
        tone: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    const next = widgets.map((w) => {
      const runtime = runtimes.get(w.type);
      return runtime
        ? { ...w, w: runtime.defaultSize.w, h: runtime.defaultSize.h }
        : w;
    });
    update(next);
    toast({ title: "Layout reset to default sizes", tone: "info" });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <DashboardTabs
          dashboards={dashboards}
          activeId={currentId}
          onSelect={selectDashboard}
          disabled={editing}
        />
        <div className="ml-auto flex items-center gap-2">
          <span className="text-[10px] text-subtle">
            {runtimes.size} widgets available
          </span>
          {!editing && (
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
              <Pencil className="h-3.5 w-3.5" />
              Customise
            </Button>
          )}
        </div>
      </div>

      <DashboardGrid
        widgets={widgets}
        runtimes={runtimes}
        editing={editing}
        onChange={update}
        onAdd={() => setPickerOpen(true)}
        onReset={reset}
        saving={saving}
        dirty={dirty}
        onSave={save}
        onCancel={() => {
          const next = dashboards.find((d) => d.id === currentId);
          if (next) {
            setWidgets(next.layout.widgets);
            setName(next.name);
          }
          setDirty(false);
          setEditing(false);
        }}
        name={name}
        onNameChange={(next) => {
          setName(next);
          setDirty(true);
        }}
      />

      {pickerOpen && (
        <WidgetPicker
          runtimes={runtimes}
          used={new Set(widgets.map((w) => w.type))}
          onSelect={addWidget}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}

function defaultConfigFor(type: string): Record<string, unknown> {
  switch (type) {
    case "metric-chart":
      return { metric: "cpu", kind: "node", range: "6h" };
    case "metric-gauge":
      return { metric: "cpu" };
    case "metric-sparkline":
      return { metric: "net_in" };
    default:
      return {};
  }
}

function DashboardTabs({
  dashboards,
  activeId,
  onSelect,
  disabled,
}: {
  dashboards: DashboardSummary[];
  activeId: string;
  onSelect: (id: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1 rounded-md border border-border bg-surface p-0.5">
      {dashboards.map((dashboard) => (
        <button
          key={dashboard.id}
          type="button"
          disabled={disabled}
          onClick={() => onSelect(dashboard.id)}
          className={cn(
            "rounded px-2.5 py-1 text-[12px] transition-colors duration-150 disabled:opacity-50",
            dashboard.id === activeId
              ? "bg-accent-muted font-medium text-accent"
              : "text-muted hover:bg-surface-hover hover:text-text",
          )}
        >
          {dashboard.name}
        </button>
      ))}
    </div>
  );
}

function WidgetPicker({
  runtimes,
  used,
  onSelect,
  onClose,
}: {
  runtimes: Map<string, WidgetRuntime>;
  used: Set<string>;
  onSelect: (runtime: WidgetRuntime) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = React.useState("");
  const entries = [...runtimes.values()].filter((runtime) =>
    runtime.title.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center p-4 pt-[10vh]">
      <button
        type="button"
        className="absolute inset-0 bg-black/55 backdrop-blur-sm"
        onClick={onClose}
        aria-label="Close widget picker"
      />
      <Card className="relative flex max-h-[70vh] w-full max-w-lg animate-scale-in flex-col overflow-hidden">
        <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
          <Plus className="h-4 w-4 text-subtle" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search widgets…"
            className="h-7 flex-1 bg-transparent text-[13px] text-text placeholder:text-subtle focus:outline-none"
          />
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close">
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-2">
          {entries.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-subtle">
              No widgets match that search.
            </p>
          ) : (
            <ul className="space-y-1">
              {entries.map((runtime) => (
                <li key={runtime.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(runtime)}
                    className="flex w-full items-start gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-surface-hover"
                  >
                    <span className="mt-0.5 text-subtle">{runtime.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="text-[13px] font-medium text-text">
                          {runtime.title}
                        </span>
                        {used.has(runtime.id) && (
                          <Check className="h-3 w-3 shrink-0 text-success" />
                        )}
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-relaxed text-subtle">
                        {runtime.description}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </div>
  );
}

/**
 * Host for a widget contributed by a module.
 *
 * Module widgets are declared as data in the manifest; the renderer for each is
 * resolved on the client from the module's registered widget id. Unknown ids
 * render an explanatory placeholder rather than breaking the dashboard.
 */
function ModuleWidgetHost({
  widgetId,
  title,
  editing,
  onRemove,
  dragHandleProps,
  config,
}: {
  widgetId: string;
  title: string;
  editing: boolean;
  onRemove?: () => void;
  dragHandleProps?: Record<string, unknown>;
  config: Record<string, unknown>;
}) {
  const [Component, setComponent] = React.useState<ModuleWidgetComponent | null>(null);
  const [missing, setMissing] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    // Module widget renderers are contributed by the module's client entry.
    import("@/modules/widget-registry")
      .then((mod) => {
        if (cancelled) return;
        const resolved = mod.moduleWidgetRenderers[widgetId];
        if (resolved) setComponent(resolved);
        else setMissing(true);
      })
      .catch(() => {
        if (!cancelled) setMissing(true);
      });
    return () => {
      cancelled = true;
    };
  }, [widgetId]);

  return (
    <div className="h-full">
      {missing ? (
        <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-border p-6 text-center text-[11px] text-subtle">
          The widget <code className="mx-1 font-mono text-muted">{widgetId}</code> is declared by
          a module that is not currently installed.
        </div>
      ) : Component ? (
        <Component
          config={config}
          title={title}
          editing={editing}
          onRemove={onRemove}
          dragHandleProps={dragHandleProps}
        />
      ) : (
        <div className="h-full animate-pulse-subtle rounded-lg border border-border bg-surface" />
      )}
    </div>
  );
}
