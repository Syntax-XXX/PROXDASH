/**
 * Public provider interface for the integration system.
 *
 * Everything an integration can do is expressed here. The core application
 * depends only on these types — never on a specific vendor. Adding a new
 * integration means implementing `IntegrationProvider` and registering it;
 * no core file needs to change.
 *
 * This module is intentionally free of framework imports so it can be used
 * from the server runtime, tests, and documentation examples alike.
 */

import type { MetricName } from "@/lib/metrics/catalog";

/* ------------------------------------------------------------------------- */
/* Capabilities                                                               */
/* ------------------------------------------------------------------------- */

/**
 * Declared abilities of a module. The UI and the alert engine use these to
 * decide which navigation entries, pages, and widget options to offer, so a
 * module that only reports storage never renders empty VM tables.
 */
export const CAPABILITIES = [
  "nodes",
  "virtual-machines",
  "containers",
  "storage",
  "network",
  "history",
  "events",
  "metrics",
  "read-only",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export type ModuleCategory =
  | "virtualization"
  | "containers"
  | "storage"
  | "network"
  | "panel"
  | "custom";

/* ------------------------------------------------------------------------- */
/* Configuration schemas                                                      */
/* ------------------------------------------------------------------------- */

/**
 * Declarative description of one configuration or credential field.
 *
 * Modules own their own configuration schema, which is what allows the core
 * settings UI to render an arbitrary integration's form without knowing
 * anything about it. Fields marked `secret` are encrypted at rest and are
 * never returned to the browser.
 */
export interface FieldDescriptor {
  name: string;
  label: string;
  type: "text" | "password" | "number" | "boolean" | "select" | "url";
  required?: boolean;
  /** Stored encrypted; write-only from the client's perspective. */
  secret?: boolean;
  placeholder?: string;
  help?: string;
  default?: string | number | boolean;
  options?: ReadonlyArray<{ value: string; label: string }>;
}

export interface ValidationResult {
  ok: boolean;
  /** Field-keyed messages, surfaced inline in the settings form. */
  errors?: Record<string, string>;
  /** Cleaned-up configuration to store instead of the submitted one. */
  config?: Record<string, unknown>;
}

/* ------------------------------------------------------------------------- */
/* Normalized data model                                                      */
/* ------------------------------------------------------------------------- */

/**
 * The normalized entity classes every integration maps onto. Keeping this list
 * closed is what lets widgets, charts, and alert rules work across vendors.
 */
export const RESOURCE_KINDS = ["node", "vm", "container", "storage"] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

export type ResourceStatus =
  | "online"
  | "offline"
  | "running"
  | "stopped"
  | "unknown";

/**
 * One monitored object, flattened into a vendor-neutral shape.
 *
 * `metrics` is keyed by normalized metric name (`cpu`, `mem_used`, ...) so a
 * chart for "cpu" renders identically for Proxmox, Docker, or anything else.
 */
export interface NormalizedResource {
  kind: ResourceKind;
  /** Stable identifier within the integration: node name, `qemu:100`, ... */
  scopeId: string;
  name: string;
  /** Owning node/host for guests and storage. */
  parentScopeId?: string | null;
  status: ResourceStatus;
  /** Metric name -> numeric value. */
  metrics: Record<string, number>;
  /** Metric name -> unit, for display formatting. */
  units?: Record<string, string>;
  /**
   * Descriptive facts keyed by normalized attribute name (`cpu_model`,
   * `storage_type`). Kept separate from `details` because the core may render
   * these; `details` is vendor-specific and the core must not read it.
   */
  attributes?: Record<string, string | number | boolean | null>;
  /** Free-form vendor detail for detail views. Never used by core logic. */
  details?: Record<string, unknown>;
}

export type EventSeverity = "info" | "warning" | "error" | "critical";
export type EventCategory =
  | "system"
  | "integration"
  | "resource"
  | "alert"
  | "auth";

export interface NormalizedEvent {
  severity: EventSeverity;
  category: EventCategory;
  title: string;
  message?: string;
  scopeId?: string | null;
  /** Dedupe key; identical fingerprints inside the window are collapsed. */
  fingerprint?: string;
  metadata?: Record<string, unknown>;
  occurredAt?: Date;
}

export interface HealthReport {
  status: "healthy" | "degraded" | "unreachable" | "misconfigured" | "unknown";
  message?: string;
  latencyMs?: number;
  details?: Record<string, unknown>;
}

/** Everything one collection cycle produced. */
export interface CollectedSnapshot {
  resources: NormalizedResource[];
  /** Integration-level metrics, e.g. reachable host count. */
  metrics?: Array<{ metric: string; value: number; unit?: string }>;
  events?: NormalizedEvent[];
  /**
   * Kinds the upstream did not answer for this time. Their resources keep the
   * last known state instead of disappearing, which would resolve their alerts.
   */
  incompleteKinds?: ResourceKind[];
}

/* ------------------------------------------------------------------------- */
/* History                                                                    */
/* ------------------------------------------------------------------------- */

export interface HistoryQuery {
  resourceKind: ResourceKind;
  scopeId: string;
  metrics: string[];
  from: Date;
  to: Date;
  /** Upper bound on returned points per series, used to downsample. */
  maxPoints?: number;
}

export interface HistoryPoint {
  /** Unix epoch milliseconds. */
  t: number;
  v: number;
}

export interface HistorySeries {
  metric: string;
  unit?: string;
  points: HistoryPoint[];
}

/* ------------------------------------------------------------------------- */
/* Runtime context                                                            */
/* ------------------------------------------------------------------------- */

export interface ProviderLogger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

/**
 * Passed to every provider call. `credentials` is decrypted in memory only for
 * the duration of the call and is never persisted back or logged.
 */
export interface ProviderContext {
  instanceId: string;
  instanceName: string;
  config: Record<string, unknown>;
  credentials: Record<string, unknown>;
  logger: ProviderLogger;
  signal?: AbortSignal;
}

/* ------------------------------------------------------------------------- */
/* UI contributions                                                           */
/* ------------------------------------------------------------------------- */

export interface WidgetDefinition {
  /** Globally unique, conventionally `<moduleId>.<widget>`. */
  id: string;
  title: string;
  description?: string;
  /** Grid units (12-column grid, 1 unit = 1 row). */
  defaultSize: { w: number; h: number };
  minSize?: { w: number; h: number };
  /** Only offered when the module declares these capabilities. */
  requiresCapabilities?: Capability[];
}

export interface NavigationEntry {
  /** Path relative to the app root, e.g. `/infrastructure/nodes`. */
  href: string;
  label: string;
  /** Lucide icon name resolved by the sidebar. */
  icon: string;
  /** Sidebar group. */
  group: "overview" | "infrastructure" | "integrations" | "system";
  requiresCapabilities?: Capability[];
}

/* ------------------------------------------------------------------------- */
/* Manifest and provider                                                      */
/* ------------------------------------------------------------------------- */

export interface ModuleManifest {
  /** Stable machine id, e.g. `proxmox`. Used as a database foreign key. */
  id: string;
  name: string;
  version: string;
  description: string;
  author?: string;
  /** Lucide icon name for the marketplace and instance list. */
  icon: string;
  category: ModuleCategory;
  capabilities: Capability[];
  /** Fields for the non-secret configuration form. */
  configFields: FieldDescriptor[];
  /** Fields for the credential form. All of these are encrypted at rest. */
  credentialFields: FieldDescriptor[];
  defaultPollIntervalSeconds: number;
  /**
   * Normalized metrics this provider can never report, for example because the
   * upstream API does not expose them. The UI uses this to explain an absent
   * value instead of implying the reading is merely missing or broken. An
   * integration that simply has no data yet must not list a metric here.
   */
  unsupportedMetrics?: MetricName[];
  docsUrl?: string;
}

/**
 * The contract every integration implements.
 *
 * `collect` is the only required data method: it returns the full normalized
 * state in one pass. History is optional because some upstreams keep no
 * time-series data — the metrics engine stores what `collect` reports either
 * way, so charts work for every module.
 */
export interface IntegrationProvider {
  manifest: ModuleManifest;

  /** Validate user input before it is persisted. */
  validateConfig(input: {
    config: Record<string, unknown>;
    credentials: Record<string, unknown>;
  }): ValidationResult;

  /**
   * Whether a changed configuration would send stored secrets somewhere else,
   * or over a weaker connection. The core then asks for the secrets again, so
   * an operator who cannot read them cannot redirect them to an own server.
   * Without this method every configuration change counts.
   */
  redirectsSecrets?(
    before: Record<string, unknown>,
    after: Record<string, unknown>,
  ): boolean;

  /**
   * Attempt a real connection using the supplied (not yet saved) credentials.
   * Used by the "Test connection" button.
   */
  testConnection(ctx: ProviderContext): Promise<HealthReport>;

  /** Health of a saved instance, called on a slower cadence than `collect`. */
  checkHealth(ctx: ProviderContext): Promise<HealthReport>;

  /** Fetch and normalize current state. Must not throw for partial failures. */
  collect(ctx: ProviderContext): Promise<CollectedSnapshot>;

  /** Optional upstream history (e.g. Proxmox RRD data) for backfill. */
  fetchHistory?(
    ctx: ProviderContext,
    query: HistoryQuery,
  ): Promise<HistorySeries[]>;

  /** Widgets this module contributes to the dashboard palette. */
  widgets?: WidgetDefinition[];

  /** Navigation entries this module registers when enabled. */
  navigation?: NavigationEntry[];

  /**
   * Release any in-process state held for an instance, called after the
   * instance is deleted or disabled. Modules that cache counters between polls
   * implement this so a stale cache cannot outlive its instance.
   */
  onInstanceRemoved?(instanceId: string): void;
}
