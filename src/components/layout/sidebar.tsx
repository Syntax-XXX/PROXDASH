"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronLeft, Menu, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { resolveIcon, type NavGroup } from "./nav";

/**
 * Collapsible sidebar.
 *
 * Collapses to an icon rail on desktop and becomes an overlay drawer on small
 * screens. The collapsed state persists in localStorage so the layout the user
 * chose survives a reload.
 */

const COLLAPSE_KEY = "infra-sidebar-collapsed";

export function Sidebar({
  groups,
  alertCount,
  footer,
}: {
  groups: NavGroup[];
  alertCount?: number;
  footer?: React.ReactNode;
}) {
  const pathname = usePathname();
  // Read the persisted preference during initialisation so the rail renders at
  // the right width immediately.
  const [collapsed, setCollapsed] = React.useState(
    () => typeof window !== "undefined" && window.localStorage.getItem(COLLAPSE_KEY) === "1",
  );
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [lastPath, setLastPath] = React.useState(pathname);

  // Close the mobile drawer when the route changes. Adjusting state during
  // render is React's documented pattern for reacting to a changed input; the
  // open drawer must not survive a navigation.
  if (lastPath !== pathname) {
    setLastPath(pathname);
    if (mobileOpen) setMobileOpen(false);
  }

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      window.localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      return next;
    });
  };

  const isActive = (href: string) =>
    pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));

  const content = (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-3">
        <Link
          href="/"
          className="flex min-w-0 items-center gap-2 rounded-md px-1 py-1"
          aria-label="Infrastructure Dashboard home"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent text-accent-foreground">
            <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
              <path
                fill="currentColor"
                d="M12 2 3 7v10l9 5 9-5V7l-9-5Zm0 2.3 6.5 3.6L12 11.5 5.5 7.9 12 4.3ZM5 9.6l6 3.3v6.5l-6-3.3V9.6Zm8 9.8v-6.5l6-3.3v6.5l-6 3.3Z"
              />
            </svg>
          </span>
          {!collapsed && (
            <span className="truncate text-[13px] font-semibold tracking-tight">
              Infrastructure
            </span>
          )}
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="ml-auto rounded-md p-1.5 text-subtle transition-colors hover:bg-surface-hover hover:text-text lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav
        className="scrollbar-thin flex-1 overflow-y-auto px-2 py-3"
        aria-label="Main navigation"
      >
        {groups.map((group) => (
          <div key={group.id} className="mb-4 last:mb-0">
            {!collapsed && (
              <p className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-widest text-subtle">
                {group.label}
              </p>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = resolveIcon(item.icon);
                const active = isActive(item.href);
                const showBadge = item.badge === "alerts" && (alertCount ?? 0) > 0;
                return (
                  <li key={`${group.id}:${item.href}`}>
                    <Link
                      href={item.href}
                      title={collapsed ? item.label : undefined}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "group relative flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] transition-colors duration-150",
                        collapsed && "justify-center px-0",
                        active
                          ? "bg-accent-muted font-medium text-accent"
                          : "text-muted hover:bg-surface-hover hover:text-text",
                      )}
                    >
                      {active && (
                        <span className="absolute inset-y-1 left-0 w-0.5 rounded-full bg-accent" />
                      )}
                      <Icon className="h-4 w-4 shrink-0" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                      {!collapsed && showBadge && (
                        <span className="ml-auto rounded-full bg-danger/15 px-1.5 py-0.5 text-[10px] font-semibold text-danger tabular">
                          {alertCount}
                        </span>
                      )}
                      {collapsed && showBadge && (
                        <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-danger" />
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {footer && (
        <div className="shrink-0 border-t border-border p-2">{footer}</div>
      )}

      <button
        type="button"
        onClick={toggleCollapsed}
        className="hidden h-9 shrink-0 items-center justify-center gap-1.5 border-t border-border text-[11px] text-subtle transition-colors hover:bg-surface-hover hover:text-text lg:flex"
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      >
        <ChevronLeft
          className={cn("h-3.5 w-3.5 transition-transform duration-200", collapsed && "rotate-180")}
        />
        {!collapsed && "Collapse"}
      </button>
    </div>
  );

  return (
    <>
      {/* Mobile trigger */}
      <button
        type="button"
        onClick={() => setMobileOpen(true)}
        className="fixed left-3 top-3 z-40 rounded-md border border-border bg-surface p-2 text-muted shadow-card transition-colors hover:text-text lg:hidden"
        aria-label="Open navigation"
      >
        <Menu className="h-4 w-4" />
      </button>

      {/* Mobile overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation overlay"
          />
          <div className="absolute inset-y-0 left-0 w-64 animate-slide-up border-r border-border">
            {content}
          </div>
        </div>
      )}

      {/* Desktop rail */}
      <aside
        className={cn(
          "sticky top-0 hidden h-dvh shrink-0 border-r border-border transition-[width] duration-200 lg:block",
          collapsed ? "w-[60px]" : "w-60",
        )}
      >
        {content}
      </aside>
    </>
  );
}
