import "server-only";
import { alertCounts } from "@/lib/alerts/engine";
import { enabledModuleIds } from "@/lib/modules/integrations";
import { navigationFor } from "@/lib/modules/registry";
import type { NavGroup, NavItem } from "@/components/layout/nav";

/**
 * Builds the sidebar navigation.
 *
 * Core entries are always present; infrastructure entries are contributed by
 * whichever modules are enabled. With no integrations installed the core still
 * renders a complete, useful application.
 */

const CORE_GROUPS: Array<{ id: NavGroup["id"]; items: NavItem[] }> = [
  {
    id: "overview",
    items: [
      { href: "/", label: "Dashboard", icon: "LayoutDashboard" },
      { href: "/status", label: "Global Status", icon: "Activity" },
      { href: "/events", label: "Events", icon: "FileClock" },
    ],
  },
  {
    id: "integrations",
    items: [
      { href: "/integrations", label: "Installed Modules", icon: "Boxes" },
      { href: "/integrations/new", label: "Add Integration", icon: "PlugZap" },
    ],
  },
  {
    id: "system",
    items: [
      { href: "/alerts", label: "Alerts", icon: "Bell", badge: "alerts" },
      { href: "/metrics", label: "Historical Metrics", icon: "History" },
      { href: "/settings", label: "Settings", icon: "Settings" },
    ],
  },
];

export async function buildNavigation(): Promise<{
  groups: NavGroup[];
  alertCount: number;
}> {
  const moduleIds = await enabledModuleIds();
  const contributed = navigationFor(moduleIds);
  const counts = await alertCounts();

  // Module entries are grouped and de-duplicated by href, so two modules that
  // both register `/infrastructure/nodes` do not produce two identical links.
  const seen = new Set<string>();
  const infrastructureItems: NavItem[] = [];
  for (const entry of contributed) {
    if (seen.has(entry.href)) continue;
    seen.add(entry.href);
    infrastructureItems.push({
      href: entry.href,
      label: entry.label,
      icon: entry.icon,
    });
  }

  const groups: NavGroup[] = [];
  for (const group of CORE_GROUPS) {
    groups.push({ id: group.id, label: labelFor(group.id), items: group.items });
  }
  // Infrastructure sits between overview and integrations, and only appears
  // when at least one module contributes an entry.
  if (infrastructureItems.length > 0) {
    groups.splice(1, 0, {
      id: "infrastructure",
      label: labelFor("infrastructure"),
      items: infrastructureItems,
    });
  }

  return { groups, alertCount: counts.firing };
}

function labelFor(id: NavGroup["id"]): string {
  return {
    overview: "Overview",
    infrastructure: "Infrastructure",
    integrations: "Integrations",
    system: "System",
  }[id];
}
