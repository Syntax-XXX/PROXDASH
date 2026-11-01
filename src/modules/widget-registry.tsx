"use client";

import { proxmoxWidgetRenderers } from "./proxmox/widgets";
import type { ModuleWidgetComponent } from "@/lib/modules/widget-types";

/**
 * Module widget renderer registry.
 *
 * Modules that contribute dashboard widgets register a renderer here, keyed by
 * the widget id declared in their manifest. The core dashboard resolves module
 * widgets through this map, so a module can ship bespoke views while the core
 * stays unaware of any vendor.
 *
 * To add a widget: declare it in the module manifest's `widgets` array and add
 * a renderer here under the same id.
 */
export const moduleWidgetRenderers: Record<string, ModuleWidgetComponent> = {
  ...proxmoxWidgetRenderers,
};
