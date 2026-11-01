/**
 * Resource attribute catalog.
 *
 * Attributes are the non-numeric counterpart to metrics: descriptive facts
 * about a resource that the UI shows as text (a CPU model, a storage backend).
 * They are normalized for the same reason metrics are — a table column labelled
 * "CPU model" must not depend on what the upstream vendor calls that field.
 *
 * A module that cannot supply an attribute omits it. Nothing is defaulted.
 */

export const ATTRIBUTE_NAMES = [
  "cpu_model",
  "cpu_cores",
  "cpu_sockets",
  "cpu_threads",
  "architecture",
  "kernel",
  "hypervisor_version",
  "storage_type",
  "ip_address",
] as const;

export type AttributeName = (typeof ATTRIBUTE_NAMES)[number];

export interface AttributeMeta {
  label: string;
  /** Grouping used by detail views. */
  category: "compute" | "system" | "storage" | "network";
  description?: string;
}

export const ATTRIBUTE_META: Record<AttributeName, AttributeMeta> = {
  cpu_model: { label: "CPU model", category: "compute" },
  cpu_cores: { label: "Cores", category: "compute" },
  cpu_sockets: { label: "Sockets", category: "compute" },
  cpu_threads: { label: "Threads", category: "compute" },
  architecture: { label: "Architecture", category: "system" },
  kernel: { label: "Kernel", category: "system" },
  hypervisor_version: { label: "Hypervisor version", category: "system" },
  storage_type: { label: "Storage type", category: "storage" },
  ip_address: { label: "IP address", category: "network" },
};

export function attributeMeta(name: string): AttributeMeta {
  return (
    ATTRIBUTE_META[name as AttributeName] ?? {
      label: name,
      category: "system",
    }
  );
}

export function isAttributeName(value: string): value is AttributeName {
  return (ATTRIBUTE_NAMES as readonly string[]).includes(value);
}
