import "server-only";
import type {
  Capability,
  IntegrationProvider,
  ModuleManifest,
  NavigationEntry,
  WidgetDefinition,
} from "./types";
import { proxmoxModule } from "@/modules/proxmox";
import { exampleModule } from "@/modules/_example";

/**
 * Module registry.
 *
 * Modules are compiled into the application and registered here. The registry
 * is the single place the core learns that an integration exists; nothing else
 * in the core imports a module directly.
 *
 * To add an integration: implement `IntegrationProvider` and add it to
 * `REGISTERED_MODULES`. See docs/INTEGRATION_GUIDE.md.
 */

const REGISTERED_MODULES: IntegrationProvider[] = [
  proxmoxModule,
  // The example module is intentionally shipped enabled-by-default in the
  // registry but disabled in the database, so it documents the interface
  // without adding noise to a fresh install.
  exampleModule,
];

const byId = new Map<string, IntegrationProvider>();
for (const mod of REGISTERED_MODULES) {
  if (byId.has(mod.manifest.id)) {
    throw new Error(`Duplicate module id registered: ${mod.manifest.id}`);
  }
  byId.set(mod.manifest.id, mod);
}

export function listModules(): IntegrationProvider[] {
  return [...REGISTERED_MODULES].sort((a, b) =>
    a.manifest.name.localeCompare(b.manifest.name),
  );
}

export function getModule(moduleId: string): IntegrationProvider | undefined {
  return byId.get(moduleId);
}

export function requireModule(moduleId: string): IntegrationProvider {
  const mod = byId.get(moduleId);
  if (!mod) throw new Error(`Unknown integration module: ${moduleId}`);
  return mod;
}

export function moduleManifests(): ModuleManifest[] {
  return listModules().map((m) => m.manifest);
}

export function moduleHasCapability(
  moduleId: string,
  capability: Capability,
): boolean {
  return getModule(moduleId)?.manifest.capabilities.includes(capability) ?? false;
}

/** All navigation entries contributed by the given enabled modules. */
export function navigationFor(moduleIds: string[]): NavigationEntry[] {
  const entries: NavigationEntry[] = [];
  for (const id of moduleIds) {
    const mod = getModule(id);
    if (!mod?.navigation) continue;
    for (const entry of mod.navigation) {
      const caps = entry.requiresCapabilities ?? [];
      if (caps.every((c) => mod.manifest.capabilities.includes(c))) {
        entries.push(entry);
      }
    }
  }
  return entries;
}

/** All widgets contributed by the given enabled modules. */
export function widgetsFor(moduleIds: string[]): WidgetDefinition[] {
  const widgets: WidgetDefinition[] = [];
  for (const id of moduleIds) {
    const mod = getModule(id);
    if (!mod?.widgets) continue;
    for (const widget of mod.widgets) {
      const caps = widget.requiresCapabilities ?? [];
      if (caps.every((c) => mod.manifest.capabilities.includes(c))) {
        widgets.push(widget);
      }
    }
  }
  return widgets;
}
