import { sql } from "drizzle-orm";
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/* ------------------------------------------------------------------------- */
/* Identity and access                                                        */
/* ------------------------------------------------------------------------- */

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    /** `admin` manages users/integrations; `operator` configures integrations;
     *  `viewer` is read-only. */
    role: text("role").notNull().default("viewer"),
    isActive: boolean("is_active").notNull().default(true),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [uniqueIndex("users_email_key").on(sql`lower(${t.email})`)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** SHA-256 of the opaque cookie value; the raw token is never stored. */
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
  },
  (t) => [
    uniqueIndex("sessions_token_hash_key").on(t.tokenHash),
    index("sessions_user_idx").on(t.userId),
    index("sessions_expires_idx").on(t.expiresAt),
  ],
);

/* ------------------------------------------------------------------------- */
/* Module registry                                                            */
/* ------------------------------------------------------------------------- */

/**
 * Module-level install state. Modules are compiled into the application, so
 * this table records whether a module is enabled and the version last seen.
 * Instance-level configuration lives in `integration_instances`.
 */
export const modules = pgTable("modules", {
  moduleId: text("module_id").primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  version: text("version").notNull().default("0.0.0"),
  /** Module-level settings that are not credentials. */
  settings: jsonb("settings").notNull().default({}),
  installedAt: timestamp("installed_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/* ------------------------------------------------------------------------- */
/* Integrations                                                               */
/* ------------------------------------------------------------------------- */

export const integrationInstances = pgTable(
  "integration_instances",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Foreign key into the in-code module registry, e.g. `proxmox`. */
    moduleId: text("module_id").notNull(),
    name: text("name").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    /** Non-secret configuration (hostnames, ports, options). Safe to read. */
    config: jsonb("config").notNull().default({}),
    /** AES-256-GCM ciphertext of the credential object. Never sent to clients. */
    credentialsEncrypted: text("credentials_encrypted"),
    /** `unknown` | `healthy` | `degraded` | `unreachable` | `misconfigured` */
    healthStatus: text("health_status").notNull().default("unknown"),
    healthMessage: text("health_message"),
    healthCheckedAt: timestamp("health_checked_at", { withTimezone: true }),
    /** Per-instance poll override in seconds; falls back to the global default. */
    pollIntervalSeconds: integer("poll_interval_seconds"),
    lastPolledAt: timestamp("last_polled_at", { withTimezone: true }),
    lastPollError: text("last_poll_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("integration_instances_module_idx").on(t.moduleId),
    index("integration_instances_enabled_idx").on(t.enabled),
  ],
);

/* ------------------------------------------------------------------------- */
/* Time-series metrics                                                        */
/* ------------------------------------------------------------------------- */

/**
 * Normalized metric samples written by every integration.
 *
 * `scopeId` identifies the monitored object within the integration: a node
 * name, `qemu:100`, `lxc:101`, or a storage id. `metric` is the normalized
 * metric name (`cpu`, `mem_used`, `netin`, ...). Keeping the shape generic is
 * what lets widgets and the alert engine stay integration-agnostic.
 */
export const metricSamples = pgTable(
  "metric_samples",
  {
    integrationInstanceId: uuid("integration_instance_id")
      .notNull()
      .references(() => integrationInstances.id, { onDelete: "cascade" }),
    /** Normalized entity class: `node`, `vm`, `container`, `storage`. */
    kind: text("kind").notNull(),
    scopeId: text("scope_id").notNull(),
    metric: text("metric").notNull(),
    value: doublePrecision("value").notNull(),
    unit: text("unit"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("metric_samples_series_idx").on(
      t.integrationInstanceId,
      t.kind,
      t.scopeId,
      t.metric,
      t.recordedAt,
    ),
    index("metric_samples_recorded_brin_idx").using(
      "brin",
      sql`${t.recordedAt}`,
    ),
    // Charts across all connections name no instance, so the first index is no help.
    index("metric_samples_metric_idx").on(t.metric, t.kind, t.recordedAt),
  ],
);

/** Latest known state per monitored object, so dashboards avoid full scans. */
export const resourceSnapshots = pgTable(
  "resource_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    integrationInstanceId: uuid("integration_instance_id")
      .notNull()
      .references(() => integrationInstances.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    scopeId: text("scope_id").notNull(),
    name: text("name").notNull(),
    /** Parent node name for guests and storage; null for nodes. */
    parentScopeId: text("parent_scope_id"),
    /** `online` | `offline` | `running` | `stopped` | `unknown` */
    status: text("status").notNull().default("unknown"),
    /** Normalized metric snapshot, keyed by metric name. */
    metrics: jsonb("metrics").notNull().default({}),
    /**
     * Normalized descriptive attributes (`cpu_model`, `storage_type`). The core
     * may render these directly, so they must stay vendor-neutral.
     */
    attributes: jsonb("attributes").notNull().default({}),
    /** Extra integration-specific detail for detail views. */
    details: jsonb("details").notNull().default({}),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("resource_snapshots_unique_idx").on(
      t.integrationInstanceId,
      t.kind,
      t.scopeId,
    ),
    index("resource_snapshots_kind_idx").on(t.kind, t.status),
    index("resource_snapshots_parent_idx").on(t.parentScopeId),
  ],
);

/* ------------------------------------------------------------------------- */
/* Events and audit                                                           */
/* ------------------------------------------------------------------------- */

export const events = pgTable(
  "events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    integrationInstanceId: uuid("integration_instance_id").references(
      () => integrationInstances.id,
      { onDelete: "cascade" },
    ),
    /** `info` | `warning` | `error` | `critical` */
    severity: text("severity").notNull().default("info"),
    /** `system` | `integration` | `resource` | `alert` | `auth` */
    category: text("category").notNull().default("system"),
    title: text("title").notNull(),
    message: text("message"),
    scopeId: text("scope_id"),
    metadata: jsonb("metadata").notNull().default({}),
    /** Dedupe key so repeated polling does not flood the feed. */
    fingerprint: text("fingerprint"),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("events_occurred_idx").on(t.occurredAt),
    index("events_severity_idx").on(t.severity, t.occurredAt),
    index("events_integration_idx").on(t.integrationInstanceId, t.occurredAt),
    index("events_fingerprint_idx").on(t.fingerprint, t.occurredAt),
  ],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    /** Acting user's email, retained even if the account is later removed. */
    actorEmail: text("actor_email"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    metadata: jsonb("metadata").notNull().default({}),
    ipAddress: text("ip_address"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("audit_log_created_idx").on(t.createdAt),
    index("audit_log_action_idx").on(t.action, t.createdAt),
  ],
);

/* ------------------------------------------------------------------------- */
/* Alerts                                                                     */
/* ------------------------------------------------------------------------- */

export const alertRules = pgTable(
  "alert_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    /** Null means "apply to every integration instance". */
    integrationInstanceId: uuid("integration_instance_id").references(
      () => integrationInstances.id,
      { onDelete: "cascade" },
    ),
    /** Rule kind: `metric` compares a metric; `status` watches liveness. */
    kind: text("kind").notNull().default("metric"),
    /** `node` | `vm` | `container` | `storage` | `integration` */
    targetKind: text("target_kind").notNull(),
    metric: text("metric"),
    /** `gt` | `gte` | `lt` | `lte` | `eq` | `neq` */
    comparator: text("comparator").notNull().default("gt"),
    threshold: doublePrecision("threshold"),
    /** Condition must hold this long before firing; dampens flapping. */
    forSeconds: integer("for_seconds").notNull().default(0),
    severity: text("severity").notNull().default("warning"),
    /** Optional scope filter, e.g. { "node": "pve1" }. */
    scopeFilter: jsonb("scope_filter").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("alert_rules_enabled_idx").on(t.enabled)],
);

export const alerts = pgTable(
  "alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ruleId: uuid("rule_id").references(() => alertRules.id, {
      onDelete: "set null",
    }),
    integrationInstanceId: uuid("integration_instance_id").references(
      () => integrationInstances.id,
      { onDelete: "cascade" },
    ),
    /** Stable key per (rule, target) so a firing alert is updated, not duplicated. */
    dedupeKey: text("dedupe_key").notNull(),
    /** `firing` | `resolved` */
    status: text("status").notNull().default("firing"),
    severity: text("severity").notNull().default("warning"),
    title: text("title").notNull(),
    message: text("message"),
    targetKind: text("target_kind").notNull(),
    scopeId: text("scope_id"),
    value: doublePrecision("value"),
    threshold: doublePrecision("threshold"),
    /** When the condition first became true, used for the `for` duration. */
    conditionSince: timestamp("condition_since", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("alerts_dedupe_key").on(t.dedupeKey),
    index("alerts_status_idx").on(t.status, t.lastSeenAt),
    index("alerts_integration_idx").on(t.integrationInstanceId),
  ],
);

export const notificationChannels = pgTable("notification_channels", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** `discord` | `ntfy` | `email` | `webhook` */
  type: text("type").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  /** Non-secret settings (channel name, topic, URL host, recipient list). */
  config: jsonb("config").notNull().default({}),
  /** AES-256-GCM ciphertext for webhook URLs, SMTP passwords, tokens. */
  credentialsEncrypted: text("credentials_encrypted"),
  /** Only notify for alerts at or above this severity. */
  minSeverity: text("min_severity").notNull().default("warning"),
  lastDeliveryAt: timestamp("last_delivery_at", { withTimezone: true }),
  lastDeliveryError: text("last_delivery_error"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/* ------------------------------------------------------------------------- */
/* Dashboards                                                                 */
/* ------------------------------------------------------------------------- */

export const dashboards = pgTable(
  "dashboards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    /**
     * Grid layout: `{ columns, widgets: [{ id, type, w, h, x, y, config }] }`.
     * The widget catalog lives in the frontend, so adding a widget type needs
     * no schema change.
     */
    layout: jsonb("layout").notNull().default({}),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("dashboards_user_idx").on(t.userId)],
);

/* ------------------------------------------------------------------------- */
/* Application settings                                                       */
/* ------------------------------------------------------------------------- */

/**
 * Key/value application settings. A single row per key keeps reads cheap and
 * lets new settings be added without a migration.
 */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull().default({}),
  updatedBy: uuid("updated_by").references(() => users.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Tracks how far history has been backfilled per integration and series. */
export const backfillState = pgTable(
  "backfill_state",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    integrationInstanceId: uuid("integration_instance_id")
      .notNull()
      .references(() => integrationInstances.id, { onDelete: "cascade" }),
    /** Human-readable series key, e.g. `node:pve1:rrddata`. */
    seriesKey: text("series_key").notNull(),
    lastBackfilledAt: timestamp("last_backfilled_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("backfill_state_unique_idx").on(
      t.integrationInstanceId,
      t.seriesKey,
    ),
  ],
);

export type User = typeof users.$inferSelect;
export type IntegrationInstance = typeof integrationInstances.$inferSelect;
export type ResourceSnapshot = typeof resourceSnapshots.$inferSelect;
export type AlertRule = typeof alertRules.$inferSelect;
export type Alert = typeof alerts.$inferSelect;
export type Dashboard = typeof dashboards.$inferSelect;
export type EventRow = typeof events.$inferSelect;
