"use client";

import * as React from "react";
import { GripVertical, MoreHorizontal, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

/**
 * Widget chrome.
 *
 * Every dashboard widget is wrapped in this frame so headers, actions, and the
 * drag handle look identical across widgets and integrations. In edit mode the
 * frame exposes a drag handle and a remove button.
 */

export function WidgetFrame({
  title,
  subtitle,
  actions,
  children,
  editing = false,
  onRemove,
  dragHandleProps,
  className,
  bodyClassName,
  footer,
  menu,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  editing?: boolean;
  onRemove?: () => void;
  dragHandleProps?: Record<string, unknown>;
  className?: string;
  bodyClassName?: string;
  footer?: React.ReactNode;
  menu?: React.ReactNode;
}) {
  const [menuOpen, setMenuOpen] = React.useState(false);

  return (
    <Card
      className={cn(
        "flex h-full flex-col overflow-hidden",
        editing && "border-accent/40 ring-1 ring-accent/20",
        className,
      )}
    >
      <div className="flex shrink-0 items-start justify-between gap-2 border-b border-border-subtle px-3 py-2">
        <div className="flex min-w-0 items-start gap-1.5">
          {editing && dragHandleProps && (
            <button
              type="button"
              {...dragHandleProps}
              className="mt-0.5 cursor-grab touch-none rounded p-0.5 text-subtle transition-colors hover:bg-surface-hover hover:text-text active:cursor-grabbing"
              aria-label={`Move ${title}`}
            >
              <GripVertical className="h-3.5 w-3.5" />
            </button>
          )}
          <div className="min-w-0">
            <h3 className="truncate text-[12px] font-semibold leading-tight text-text">
              {title}
            </h3>
            {subtitle && (
              <p className="mt-0.5 truncate text-[10px] text-subtle">{subtitle}</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {actions}
          {(menu || editing) && (
            <div className="relative">
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label={`${title} options`}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </Button>
              {menuOpen && (
                <>
                  <button
                    type="button"
                    className="fixed inset-0 z-10"
                    onClick={() => setMenuOpen(false)}
                    aria-label="Close menu"
                  />
                  <div className="absolute right-0 top-full z-20 mt-1 min-w-40 animate-scale-in rounded-md border border-border-strong bg-surface-overlay p-1 shadow-popover">
                    {menu}
                    {editing && onRemove && (
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onRemove();
                        }}
                        className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[12px] text-danger transition-colors hover:bg-danger/10"
                      >
                        <X className="h-3.5 w-3.5" />
                        Remove widget
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className={cn("min-h-0 flex-1 overflow-auto scrollbar-thin p-3", bodyClassName)}>
        {children}
      </div>

      {footer && (
        <div className="shrink-0 border-t border-border-subtle px-3 py-2 text-[10px] text-subtle">
          {footer}
        </div>
      )}
    </Card>
  );
}

/** Menu item used inside a widget's overflow menu. */
export function WidgetMenuItem({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[12px] text-muted transition-colors hover:bg-surface-hover hover:text-text"
    >
      {children}
    </button>
  );
}

/** Consistent empty state for widgets with nothing to show. */
export function WidgetEmpty({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex h-full min-h-32 flex-col items-center justify-center gap-2 px-4 py-6 text-center">
      {icon && <div className="text-subtle">{icon}</div>}
      <p className="text-[12px] font-medium text-muted">{title}</p>
      {description && (
        <p className="max-w-56 text-[11px] leading-relaxed text-subtle">{description}</p>
      )}
      {action}
    </div>
  );
}

/** Inline error shown when a widget's data source is unavailable. */
export function WidgetError({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex h-full min-h-32 flex-col items-center justify-center gap-2 px-4 py-6 text-center">
      <p className="text-[12px] font-medium text-danger">Could not load data</p>
      <p className="max-w-64 text-[11px] leading-relaxed text-subtle">{message}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}
