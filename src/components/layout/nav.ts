import type { LucideIcon } from "lucide-react";
import {
  Activity,
  Bell,
  Box,
  Boxes,
  CircleGauge,
  Gauge,
  HardDrive,
  History,
  LayoutDashboard,
  MonitorPlay,
  Plug,
  Server,
  Settings,
  ShieldCheck,
  Store,
  Webhook,
  MessageSquare,
  Mail,
  PlugZap,
  SquareStack,
  FileClock,
} from "lucide-react";

/**
 * Icon resolution.
 *
 * Modules reference icons by name so the manifest stays plain data and can be
 * serialized. This map is the single place names resolve to components.
 */
const ICONS: Record<string, LucideIcon> = {
  Activity,
  Bell,
  Box,
  Boxes,
  CircleGauge,
  Gauge,
  HardDrive,
  History,
  LayoutDashboard,
  MonitorPlay,
  Plug,
  PlugZap,
  Server,
  Settings,
  ShieldCheck,
  Store,
  Webhook,
  MessageSquare,
  Mail,
  SquareStack,
  FileClock,
};

export function resolveIcon(name: string | undefined): LucideIcon {
  if (name && ICONS[name]) return ICONS[name];
  return Plug;
}

export interface NavItem {
  href: string;
  label: string;
  icon: string;
  /** Set by the server when the entry comes from a module. */
  moduleId?: string;
  badge?: "alerts" | "events" | null;
}

export interface NavGroup {
  id: "overview" | "infrastructure" | "integrations" | "system";
  label: string;
  items: NavItem[];
}

export const GROUP_ORDER: NavGroup["id"][] = [
  "overview",
  "infrastructure",
  "integrations",
  "system",
];

export const GROUP_LABELS: Record<NavGroup["id"], string> = {
  overview: "Overview",
  infrastructure: "Infrastructure",
  integrations: "Integrations",
  system: "System",
};
