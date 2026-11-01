"use client";

import * as React from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Check, GripVertical, LayoutGrid, Plus, RotateCcw, Save, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { WidgetFrame } from "./widget-frame";
import type { DashboardWidget } from "@/lib/dashboards/service";
import type { WidgetRuntime } from "./widget-catalog";

/**
 * Dashboard grid.
 *
 * A responsive, 12-column CSS grid with drag-to-reorder and per-widget size
 * controls. Layouts are persisted per user through the dashboards API.
 *
 * Sizing is expressed in grid units rather than pixels so a saved layout looks
 * correct at any viewport width; the grid collapses to fewer columns on small
 * screens and each widget then spans the full width.
 */

export interface DashboardGridProps {
  widgets: DashboardWidget[];
  runtimes: Map<string, WidgetRuntime>;
  editing: boolean;
  onChange: (widgets: DashboardWidget[]) => void;
  onAdd: () => void;
  onReset: () => void;
  saving: boolean;
  dirty: boolean;
  onSave: () => void;
  onCancel: () => void;
  name: string;
  onNameChange: (name: string) => void;
}

export function DashboardGrid({
  widgets,
  runtimes,
  editing,
  onChange,
  onAdd,
  onReset,
  saving,
  dirty,
  onSave,
  onCancel,
  name,
  onNameChange,
}: DashboardGridProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const ids = React.useMemo(() => widgets.map((w) => w.id), [widgets]);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from === -1 || to === -1) return;
    // Reordering swaps positions while preserving each widget's size, so the
    // visual result matches what the user dragged.
    const reordered = arrayMove(widgets, from, to);
    onChange(reordered.map((w, index) => ({ ...w, y: index * 3 })));
  };

  const setSize = (id: string, w: number, h: number) => {
    onChange(widgets.map((widget) => (widget.id === id ? { ...widget, w, h } : widget)));
  };

  const remove = (id: string) => {
    onChange(widgets.filter((widget) => widget.id !== id));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {editing ? (
          <>
            <input
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              aria-label="Dashboard name"
              className="h-8 w-48 rounded-md border border-border bg-surface-raised px-2.5 text-[13px] text-text focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/25"
            />
            <Button variant="secondary" size="sm" onClick={onAdd}>
              <Plus className="h-3.5 w-3.5" />
              Add widget
            </Button>
            <Button variant="ghost" size="sm" onClick={onReset}>
              <RotateCcw className="h-3.5 w-3.5" />
              Reset layout
            </Button>
            <div className="ml-auto flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={onCancel}>
                <X className="h-3.5 w-3.5" />
                Cancel
              </Button>
              <Button variant="primary" size="sm" onClick={onSave} disabled={saving || !dirty}>
                {saving ? (
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-accent-foreground/40 border-t-accent-foreground" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                Save layout
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="flex items-center gap-1.5 text-[11px] text-subtle">
              <LayoutGrid className="h-3.5 w-3.5" />
              {widgets.length} widget{widgets.length === 1 ? "" : "s"}
            </p>
            {dirty && (
              <span className="flex items-center gap-1 text-[11px] text-warning">
                <Check className="h-3 w-3" />
                Unsaved changes
              </span>
            )}
          </>
        )}
      </div>

      {widgets.length === 0 ? (
        <Card className="flex flex-col items-center justify-center gap-3 border-dashed py-16">
          <LayoutGrid className="h-6 w-6 text-subtle" />
          <div className="text-center">
            <p className="text-[13px] font-medium text-text">This dashboard is empty</p>
            <p className="mt-1 text-[11px] text-subtle">
              Add widgets to build the overview you want.
            </p>
          </div>
          <Button variant="primary" size="sm" onClick={onAdd}>
            <Plus className="h-3.5 w-3.5" />
            Add widget
          </Button>
        </Card>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext items={ids} strategy={rectSortingStrategy}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
              {widgets.map((widget) => {
                const runtime = runtimes.get(widget.type);
                return (
                  <SortableWidget
                    key={widget.id}
                    widget={widget}
                    runtime={runtime}
                    editing={editing}
                    onRemove={() => remove(widget.id)}
                    onResize={(w, h) => setSize(widget.id, w, h)}
                  />
                );
              })}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}

/** Grid-unit span classes; Tailwind needs literal class names to detect them. */
const SPAN_CLASS: Record<number, string> = {
  1: "lg:col-span-1",
  2: "lg:col-span-2",
  3: "lg:col-span-3",
  4: "lg:col-span-4",
  5: "lg:col-span-5",
  6: "lg:col-span-6",
  7: "lg:col-span-7",
  8: "lg:col-span-8",
  9: "lg:col-span-9",
  10: "lg:col-span-10",
  11: "lg:col-span-11",
  12: "lg:col-span-12",
};

const ROW_HEIGHT_PX = 76;

function SortableWidget({
  widget,
  runtime,
  editing,
  onRemove,
  onResize,
}: {
  widget: DashboardWidget;
  runtime?: WidgetRuntime;
  editing: boolean;
  onRemove: () => void;
  onResize: (w: number, h: number) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: widget.id, disabled: !editing });

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
    zIndex: isDragging ? 40 : undefined,
  };

  if (!runtime) {
    return (
      <div
        ref={setNodeRef}
        style={style}
        className={cn("lg:col-span-4", SPAN_CLASS[Math.min(widget.w, 12)] ?? "lg:col-span-4")}
      >
        <WidgetFrame title={widget.title ?? widget.type} editing={editing} onRemove={onRemove}>
          <div className="flex h-full items-center justify-center p-6 text-center text-[11px] text-subtle">
            Widget type <code className="mx-1 font-mono text-muted">{widget.type}</code> is not
            available in this build. It may belong to a module that is not installed.
          </div>
        </WidgetFrame>
      </div>
    );
  }

  const height = Math.max(widget.h, runtime.minSize.h) * ROW_HEIGHT_PX;

  return (
    <div
      ref={setNodeRef}
      style={{ ...style, minHeight: height }}
      className={cn(
        "sm:col-span-1",
        SPAN_CLASS[Math.min(Math.max(widget.w, runtime.minSize.w), 12)],
        isDragging && "opacity-60",
      )}
    >
      <div className="relative h-full">
        {runtime.render({
          config: widget.config ?? {},
          title: widget.title ?? runtime.title,
          editing,
          onRemove,
          dragHandleProps: editing ? { ...attributes, ...listeners } : undefined,
        })}

        {editing && (
          <div className="absolute bottom-1.5 right-1.5 z-10 flex items-center gap-1 rounded-md border border-border-strong bg-surface-overlay/95 px-1.5 py-1 shadow-popover backdrop-blur">
            <span className="px-0.5 text-[9px] uppercase tracking-wider text-subtle">W</span>
            <SizeStepper
              value={widget.w}
              min={runtime.minSize.w}
              max={12}
              onChange={(w) => onResize(w, widget.h)}
            />
            <span className="ml-1 px-0.5 text-[9px] uppercase tracking-wider text-subtle">H</span>
            <SizeStepper
              value={widget.h}
              min={runtime.minSize.h}
              max={8}
              onChange={(h) => onResize(widget.w, h)}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function SizeStepper({
  value,
  min,
  max,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
}) {
  return (
    <span className="flex items-center gap-0.5">
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - 1))}
        disabled={value <= min}
        className="flex h-4 w-4 items-center justify-center rounded text-[11px] text-muted transition-colors hover:bg-surface-hover disabled:opacity-30"
        aria-label="Decrease size"
      >
        −
      </button>
      <span className="w-4 text-center text-[10px] font-medium tabular text-text">{value}</span>
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + 1))}
        disabled={value >= max}
        className="flex h-4 w-4 items-center justify-center rounded text-[11px] text-muted transition-colors hover:bg-surface-hover disabled:opacity-30"
        aria-label="Increase size"
      >
        +
      </button>
    </span>
  );
}

export { GripVertical };
