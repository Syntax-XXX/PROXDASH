"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bell,
  LogOut,
  Moon,
  Search,
  Sun,
  User,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { useTheme } from "./theme-provider";
import { Sidebar } from "./sidebar";
import { CommandPalette } from "./command-palette";
import type { NavGroup } from "./nav";
import { Button } from "@/components/ui/button";

/**
 * Application shell.
 *
 * Owns the sidebar, the top bar, the command palette, and the keyboard
 * shortcuts (⌘K / Ctrl-K for search). Pages render into `children`.
 */

export interface ShellUser {
  name: string;
  email: string;
  role: string;
}

export interface ShellIntegration {
  id: string;
  name: string;
  moduleName: string;
  healthStatus: string;
}

export function AppShell({
  groups,
  user,
  alertCount,
  children,
  title,
  description,
  actions,
}: {
  groups: NavGroup[];
  user: ShellUser;
  alertCount: number;
  children: React.ReactNode;
  title?: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const router = useRouter();

  // Global keyboard shortcut for the command palette.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const navItems = React.useMemo(
    () =>
      groups.flatMap((group) =>
        group.items.map((item) => ({
          href: item.href,
          label: item.label,
          icon: item.icon,
          group: group.label,
        })),
      ),
    [groups],
  );

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  };

  return (
    <div className="flex min-h-dvh">
      <Sidebar
        groups={groups}
        alertCount={alertCount}
        footer={
          <div className="flex items-center gap-2 px-1 py-1">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-muted text-[11px] font-semibold uppercase text-accent">
              {user.name.slice(0, 1)}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11px] font-medium leading-tight text-text">
                {user.name}
              </p>
              <p className="truncate text-[10px] capitalize leading-tight text-subtle">
                {user.role}
              </p>
            </div>
            <button
              type="button"
              onClick={logout}
              title="Sign out"
              aria-label="Sign out"
              className="rounded p-1 text-subtle transition-colors hover:bg-surface-hover hover:text-text"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        }
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b border-border bg-canvas/85 px-4 pl-14 backdrop-blur-md lg:pl-4">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className={cn(
              "group flex h-8 flex-1 items-center gap-2 rounded-md border border-border bg-surface px-2.5 text-left text-[13px] text-subtle",
              "transition-colors hover:border-border-strong hover:text-muted sm:max-w-xs",
            )}
          >
            <Search className="h-3.5 w-3.5" />
            <span className="flex-1 truncate">Search…</span>
            <kbd className="hidden rounded border border-border bg-surface-hover px-1.5 py-0.5 font-mono text-[10px] sm:block">
              ⌘K
            </kbd>
          </button>

          <div className="ml-auto flex items-center gap-1.5">
            <Link
              href="/alerts"
              className="relative rounded-md p-2 text-subtle transition-colors hover:bg-surface-hover hover:text-text"
              aria-label={`Alerts${alertCount > 0 ? ` (${alertCount} firing)` : ""}`}
            >
              <Bell className="h-4 w-4" />
              {alertCount > 0 && (
                <span className="absolute right-1 top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-danger px-1 text-[9px] font-semibold text-white tabular">
                  {alertCount > 99 ? "99+" : alertCount}
                </span>
              )}
            </Link>
            <ThemeToggle />
            <Link
              href="/settings"
              className="rounded-md p-2 text-subtle transition-colors hover:bg-surface-hover hover:text-text"
              aria-label="Settings"
            >
              <User className="h-4 w-4" />
            </Link>
          </div>
        </header>

        <main className="min-w-0 flex-1">
          {(title || actions) && (
            <div className="flex flex-wrap items-end justify-between gap-3 px-4 pt-5 lg:px-6">
              <div className="min-w-0">
                {title && (
                  <h1 className="text-lg font-semibold tracking-tight text-text">
                    {title}
                  </h1>
                )}
                {description && (
                  <p className="mt-1 text-xs text-muted">{description}</p>
                )}
              </div>
              {actions && <div className="flex items-center gap-2">{actions}</div>}
            </div>
          )}
          <div className="px-4 py-5 lg:px-6">{children}</div>
        </main>
      </div>

      <CommandPalette
        navItems={navItems}
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
      />
    </div>
  );
}

function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => {
    const timer = globalThis.setTimeout(() => setMounted(true), 0);
    return () => globalThis.clearTimeout(timer);
  }, []);

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={toggleTheme}
      aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
      title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
    >
      {mounted && theme === "dark" ? (
        <Sun className="h-4 w-4" />
      ) : (
        <Moon className="h-4 w-4" />
      )}
    </Button>
  );
}
