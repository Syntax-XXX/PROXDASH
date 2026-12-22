import "server-only";
import { query } from "@/lib/db/pool";
import { METRIC_NAMES } from "@/lib/metrics/catalog";
import { NotFoundError, ValidationError } from "@/lib/modules/integrations";
import type { ResourceKind } from "@/lib/modules/types";

/**
 * Alert engine.
 *
 * Deliberately integration-agnostic: a rule names a normalized metric (or a
 * liveness condition) and a target kind, and is evaluated against the snapshot
 * table. Adding a new integration therefore makes its resources alertable
 * without any change here.
 *
 * Rules support a `for` duration, so a brief spike does not page anyone: until
 * it has elapsed the row is `pending`, which no reader reports as an alert. An
 * alert that stops being true is resolved rather than deleted, preserving
 * history.
 */

export type Comparator = "gt" | "gte" | "lt" | "lte" | "eq" | "neq";
export type AlertKind = "metric" | "status";
export type AlertStatus = "firing" | "resolved";

export interface AlertRuleRow {
  id: string;
  name: string;
  enabled: boolean;
  integration_instance_id: string | null;
  kind: string;
  target_kind: string;
  metric: string | null;
  comparator: string;
  threshold: number | null;
  for_seconds: number;
  severity: string;
  scope_filter: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

export interface AlertRow {
  id: string;
  rule_id: string | null;
  rule_name: string | null;
  integration_instance_id: string | null;
  integration_name: string | null;
  dedupe_key: string;
  status: string;
  severity: string;
  title: string;
  message: string | null;
  target_kind: string;
  scope_id: string | null;
  value: number | null;
  threshold: number | null;
  condition_since: Date | null;
  started_at: Date;
  last_seen_at: Date;
  resolved_at: Date | null;
}

function compare(value: number, comparator: string, threshold: number): boolean {
  switch (comparator) {
    case "gt":
      return value > threshold;
    case "gte":
      return value >= threshold;
    case "lt":
      return value < threshold;
    case "lte":
      return value <= threshold;
    case "eq":
      return value === threshold;
    case "neq":
      return value !== threshold;
    default:
      return false;
  }
}

function comparatorSymbol(comparator: string): string {
  return { gt: ">", gte: "≥", lt: "<", lte: "≤", eq: "=", neq: "≠" }[comparator] ?? "?";
}

/** An alert that started firing or was resolved during one evaluation. */
export interface AlertTransition {
  status: AlertStatus;
  severity: string;
  title: string;
  message: string;
  targetKind: string;
  scopeId: string | null;
  value: number | null;
  threshold: number | null;
  integrationName: string | null;
}

interface SnapshotCandidate {
  integration_instance_id: string;
  integration_name: string;
  module_id: string;
  kind: string;
  scope_id: string;
  name: string;
  parent_scope_id: string | null;
  status: string;
  metrics: Record<string, number>;
  attributes: Record<string, unknown>;
}

/** Evaluates every enabled rule against current snapshots and updates alerts. */
export async function evaluateAlerts(): Promise<{
  evaluated: number;
  fired: number;
  resolved: number;
  transitions: AlertTransition[];
}> {
  const rules = await query<AlertRuleRow>(
    `select id, name, enabled, integration_instance_id, kind, target_kind, metric,
            comparator, threshold, for_seconds, severity, scope_filter, created_at, updated_at
       from alert_rules where enabled = true`,
  );

  const snapshots = await query<SnapshotCandidate>(
    `select s.integration_instance_id, i.name as integration_name, i.module_id,
            s.kind, s.scope_id, s.name, s.parent_scope_id, s.status, s.metrics, s.attributes
       from resource_snapshots s
       join integration_instances i on i.id = s.integration_instance_id
       join modules m on m.module_id = i.module_id and m.enabled = true
      where i.enabled = true`,
  );
  // Integrations are alertable too: their liveness is the recorded health.
  const integrations = await query<SnapshotCandidate>(
    `select i.id as integration_instance_id, i.name as integration_name, i.module_id,
            'integration' as kind, i.id::text as scope_id, i.name,
            null as parent_scope_id,
            case when i.health_status in ('unreachable', 'misconfigured')
                 then 'offline' else 'online' end as status,
            '{}'::jsonb as metrics, '{}'::jsonb as attributes
       from integration_instances i
       join modules m on m.module_id = i.module_id and m.enabled = true
      where i.enabled = true`,
  );
  const candidates = [...snapshots, ...integrations];

  const now = new Date();
  const transitions: AlertTransition[] = [];
  const activeKeys = new Set<string>();

  for (const rule of rules) {
    const targets = candidates.filter((s) => s.kind === rule.target_kind);
    for (const target of targets) {
      if (
        rule.integration_instance_id &&
        rule.integration_instance_id !== target.integration_instance_id
      ) {
        continue;
      }
      const filter = rule.scope_filter ?? {};
      if (Object.keys(filter).length > 0) {
        const matches = Object.entries(filter).every(([key, expected]) => {
          // Scope filters match normalized fields only, so a rule written once
          // works against every integration.
          if (key === "name") return target.name === expected;
          if (key === "module") return target.module_id === expected;
          if (key === "kind") return target.kind === expected;
          if (key === "scopeId") return target.scope_id === expected;
          if (key === "node") return target.parent_scope_id === expected;
          if (key.startsWith("attr.")) {
            return target.attributes?.[key.slice(5)] === expected;
          }
          return false;
        });
        if (!matches) continue;
      }

      let conditionTrue = false;
      let value: number | null = null;

      if (rule.kind === "status") {
        // Liveness rules fire when the resource is not in a healthy state.
        conditionTrue = target.status === "offline" || target.status === "stopped";
        value = null;
      } else {
        const raw = target.metrics?.[rule.metric ?? ""];
        if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
        value = raw;
        conditionTrue =
          rule.threshold !== null && compare(value, rule.comparator, rule.threshold);
      }

      const dedupeKey = `${rule.id}:${target.integration_instance_id}:${target.kind}:${target.scope_id}`;

      if (conditionTrue) {
        activeKeys.add(dedupeKey);
        const existing = await query<AlertRow>(
          `select * from alerts where dedupe_key = $1`,
          [dedupeKey],
        );
        const current = existing[0];

        // A `for` duration suppresses the alert until the condition has held
        // long enough.
        const conditionSince =
          current && current.status !== "resolved" && current.condition_since
            ? new Date(current.condition_since)
            : now;
        const heldSeconds = (now.getTime() - conditionSince.getTime()) / 1000;
        const alreadyFiring = current?.status === "firing";
        const firing = alreadyFiring || heldSeconds >= (rule.for_seconds ?? 0);

        const title =
          rule.kind === "status"
            ? `${target.name} is ${target.status}`
            : `${target.name}: ${rule.metric} ${comparatorSymbol(rule.comparator)} ${rule.threshold}`;
        const message =
          rule.kind === "status"
            ? `Reported status is "${target.status}".`
            : `Current value ${value?.toFixed(2)} ${comparatorSymbol(rule.comparator)} threshold ${rule.threshold}.`;

        if (!current) {
          await query(
            `insert into alerts
               (rule_id, integration_instance_id, dedupe_key, status, severity, title, message,
                target_kind, scope_id, value, threshold, condition_since, started_at, last_seen_at)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now(), now())`,
            [
              rule.id,
              target.integration_instance_id,
              dedupeKey,
              firing ? "firing" : "pending",
              rule.severity,
              title,
              message,
              rule.target_kind,
              target.scope_id,
              value,
              rule.threshold,
              conditionSince,
            ],
          );
        } else if (firing) {
          await query(
            `update alerts
                set status = 'firing', severity = $2, title = $3, message = $4,
                    value = $5, threshold = $6, condition_since = $7,
                    started_at = case when status = 'firing' then started_at else now() end,
                    last_seen_at = now(), resolved_at = null
              where dedupe_key = $1`,
            [dedupeKey, rule.severity, title, message, value, rule.threshold, conditionSince],
          );
        } else {
          // Leave the rest of the row alone: it still describes the last resolved alert.
          await query(
            `update alerts set status = 'pending', condition_since = $2 where dedupe_key = $1`,
            [dedupeKey, conditionSince],
          );
        }

        if (firing && !alreadyFiring) {
          transitions.push({
            status: "firing",
            severity: rule.severity,
            title,
            message,
            targetKind: rule.target_kind,
            scopeId: target.scope_id,
            value,
            threshold: rule.threshold,
            integrationName: target.integration_name,
          });
        }
      }
    }
  }

  // A pending condition that cleared never became an alert. Restore the resolved
  // alert it was tracked on, or drop the row when there was none.
  const pending = await query<{ id: string; dedupe_key: string; resolved_at: Date | null }>(
    `select id, dedupe_key, resolved_at from alerts where status = 'pending'`,
  );
  for (const alert of pending) {
    if (activeKeys.has(alert.dedupe_key)) continue;
    await query(
      alert.resolved_at
        ? `update alerts set status = 'resolved' where id = $1`
        : `delete from alerts where id = $1`,
      [alert.id],
    );
  }

  // Resolve firing alerts whose condition no longer holds.
  const firing = await query<AlertRow>(
    `select a.*, i.name as integration_name
       from alerts a
       left join integration_instances i on i.id = a.integration_instance_id
      where a.status = 'firing'`,
  );
  for (const alert of firing) {
    if (!activeKeys.has(alert.dedupe_key)) {
      const message = "The condition that triggered this alert is no longer true.";
      await query(
        `update alerts
            set status = 'resolved', resolved_at = now(), last_seen_at = now()
          where id = $1`,
        [alert.id],
      );
      await query(
        `insert into events (severity, category, title, message, metadata)
         values ('info', 'alert', $1, $2, $3)`,
        [`Resolved: ${alert.title}`, message, JSON.stringify({ alertId: alert.id })],
      );
      transitions.push({
        status: "resolved",
        severity: alert.severity,
        title: alert.title,
        message,
        targetKind: alert.target_kind,
        scopeId: alert.scope_id,
        value: alert.value,
        threshold: alert.threshold,
        integrationName: alert.integration_name,
      });
    }
  }

  return {
    evaluated: rules.length,
    fired: transitions.filter((t) => t.status === "firing").length,
    resolved: transitions.filter((t) => t.status === "resolved").length,
    transitions,
  };
}

export async function listRules(): Promise<AlertRuleRow[]> {
  return query<AlertRuleRow>(
    `select id, name, enabled, integration_instance_id, kind, target_kind, metric,
            comparator, threshold, for_seconds, severity, scope_filter, created_at, updated_at
       from alert_rules order by created_at desc`,
  );
}

export interface AlertRuleInput {
  name: string;
  enabled?: boolean;
  integrationInstanceId?: string | null;
  kind: AlertKind;
  targetKind: ResourceKind | "integration";
  metric?: string | null;
  comparator?: Comparator;
  threshold?: number | null;
  forSeconds?: number;
  severity?: string;
  scopeFilter?: Record<string, unknown>;
}

/** A metric rule without a known metric or a limit would silently never fire. */
function assertUsable(rule: {
  kind: string;
  targetKind: string;
  metric?: string | null;
  threshold?: number | null;
}): void {
  if (rule.kind !== "metric") return;
  const errors: Record<string, string> = {};
  if (rule.targetKind === "integration") {
    errors.targetKind = "Integrations have no metrics; use an availability rule.";
  }
  if (!rule.metric || !(METRIC_NAMES as readonly string[]).includes(rule.metric)) {
    errors.metric = "Choose a metric.";
  }
  if (typeof rule.threshold !== "number") errors.threshold = "Enter a threshold.";
  if (Object.keys(errors).length > 0) throw new ValidationError(errors);
}

export async function createRule(input: AlertRuleInput): Promise<AlertRuleRow> {
  assertUsable(input);
  const rows = await query<AlertRuleRow>(
    `insert into alert_rules
       (name, enabled, integration_instance_id, kind, target_kind, metric, comparator,
        threshold, for_seconds, severity, scope_filter)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     returning *`,
    [
      input.name,
      input.enabled ?? true,
      input.integrationInstanceId ?? null,
      input.kind,
      input.targetKind,
      input.metric ?? null,
      input.comparator ?? "gt",
      input.threshold ?? null,
      input.forSeconds ?? 0,
      input.severity ?? "warning",
      JSON.stringify(input.scopeFilter ?? {}),
    ],
  );
  return rows[0];
}

export async function updateRule(
  id: string,
  input: Partial<AlertRuleInput>,
): Promise<void> {
  const existing = await query<AlertRuleRow>(
    `select * from alert_rules where id = $1`,
    [id],
  );
  const current = existing[0];
  if (!current) throw new NotFoundError("Alert rule not found.");
  // Switching a rule off must work even if it was stored incomplete.
  const redefined = [input.kind, input.targetKind, input.metric, input.threshold];
  if (redefined.some((value) => value !== undefined)) assertUsable({
    kind: input.kind ?? current.kind,
    targetKind: input.targetKind ?? current.target_kind,
    metric: input.metric === undefined ? current.metric : input.metric,
    threshold: input.threshold === undefined ? current.threshold : input.threshold,
  });

  await query(
    `update alert_rules
        set name = $2, enabled = $3, integration_instance_id = $4, kind = $5,
            target_kind = $6, metric = $7, comparator = $8, threshold = $9,
            for_seconds = $10, severity = $11, scope_filter = $12, updated_at = now()
      where id = $1`,
    [
      id,
      input.name ?? current.name,
      input.enabled ?? current.enabled,
      input.integrationInstanceId === undefined
        ? current.integration_instance_id
        : input.integrationInstanceId,
      input.kind ?? current.kind,
      input.targetKind ?? current.target_kind,
      input.metric === undefined ? current.metric : input.metric,
      input.comparator ?? current.comparator,
      input.threshold === undefined ? current.threshold : input.threshold,
      input.forSeconds ?? current.for_seconds,
      input.severity ?? current.severity,
      JSON.stringify(input.scopeFilter ?? current.scope_filter ?? {}),
    ],
  );
}

export async function deleteRule(id: string): Promise<void> {
  await query(`delete from alert_rules where id = $1`, [id]);
}

export async function listAlerts(options: {
  status?: AlertStatus;
  severities?: string[];
  limit?: number;
} = {}): Promise<AlertRow[]> {
  const conditions: string[] = ["a.status <> 'pending'"];
  const params: unknown[] = [];
  if (options.status) {
    params.push(options.status);
    conditions.push(`a.status = $${params.length}`);
  }
  if (options.severities?.length) {
    params.push(options.severities);
    conditions.push(`a.severity = any($${params.length})`);
  }
  const where = `where ${conditions.join(" and ")}`;
  return query<AlertRow>(
    `select a.id, a.rule_id, r.name as rule_name, a.integration_instance_id,
            i.name as integration_name, a.dedupe_key, a.status, a.severity, a.title,
            a.message, a.target_kind, a.scope_id, a.value, a.threshold,
            a.condition_since, a.started_at, a.last_seen_at, a.resolved_at
       from alerts a
       left join alert_rules r on r.id = a.rule_id
       left join integration_instances i on i.id = a.integration_instance_id
       ${where}
      order by
        case a.severity when 'critical' then 0 when 'error' then 1 when 'warning' then 2 else 3 end,
        a.last_seen_at desc
      limit ${Math.min(options.limit ?? 100, 500)}`,
    params,
  );
}

export async function alertCounts(): Promise<{
  firing: number;
  critical: number;
  warning: number;
  resolved: number;
}> {
  const rows = await query<{ status: string; severity: string; count: string }>(
    `select status, severity, count(*)::text as count from alerts group by status, severity`,
  );
  let firing = 0;
  let critical = 0;
  let warning = 0;
  let resolved = 0;
  for (const row of rows) {
    const n = Number.parseInt(row.count, 10);
    if (row.status === "firing") {
      firing += n;
      if (row.severity === "critical") critical += n;
      if (row.severity === "warning") warning += n;
    } else if (row.status === "resolved") {
      resolved += n;
    }
  }
  return { firing, critical, warning, resolved };
}
