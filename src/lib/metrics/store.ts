import "server-only";
import { escapeLike, getPool, query } from "@/lib/db/pool";
import type { NormalizedResource, ResourceKind } from "@/lib/modules/types";
import { bucketSeconds, getTimeRange, type TimeRangeId } from "./ranges";

/**
 * Metrics storage and query layer.
 *
 * Samples are stored one row per (series, timestamp). Reads are aggregated in
 * SQL with `time_bucket`-style arithmetic so the database does the reduction
 * rather than shipping raw rows to Node. Writes are batched into a single
 * multi-row INSERT per poll.
 */

export interface MetricSampleInput {
  integrationInstanceId: string;
  kind: ResourceKind;
  scopeId: string;
  metric: string;
  value: number;
  unit?: string | null;
  recordedAt: Date;
}

/** Insert samples in batches, skipping non-finite values. */
export async function insertSamples(samples: MetricSampleInput[]): Promise<number> {
  const clean = samples.filter((s) => Number.isFinite(s.value));
  if (clean.length === 0) return 0;

  const COLUMNS = 6;
  const BATCH_SIZE = 500;
  let inserted = 0;

  for (let i = 0; i < clean.length; i += BATCH_SIZE) {
    const batch = clean.slice(i, i + BATCH_SIZE);
    const values: unknown[] = [];
    const placeholders = batch.map((s, idx) => {
      const base = idx * COLUMNS;
      values.push(
        s.integrationInstanceId,
        s.kind,
        s.scopeId,
        s.metric,
        s.value,
        s.recordedAt,
      );
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6})`;
    });
    await query(
      `insert into metric_samples
         (integration_instance_id, kind, scope_id, metric, value, recorded_at)
       values ${placeholders.join(",")}`,
      values,
    );
    inserted += batch.length;
  }
  return inserted;
}

export interface SeriesQuery {
  integrationInstanceId?: string;
  integrationInstanceIds?: string[];
  kind?: ResourceKind;
  scopeId?: string;
  metric: string;
  range: TimeRangeId;
  /** Optional explicit window, overriding `range`. */
  from?: Date;
  to?: Date;
}

export interface SeriesResult {
  integrationInstanceId: string;
  scopeId: string;
  metric: string;
  points: Array<{ t: number; v: number }>;
  latest: number | null;
  min: number | null;
  max: number | null;
  avg: number | null;
}

/**
 * Read one aggregated series.
 *
 * Buckets are computed as `floor(epoch / width)`, which uses the existing
 * composite index on (instance, kind, scope, metric, recorded_at) and keeps
 * the grouping in the database.
 */
export async function readSeries(input: SeriesQuery): Promise<SeriesResult[]> {
  const range = getTimeRange(input.range);
  const from = input.from ?? new Date(Date.now() - range.seconds * 1000);
  const to = input.to ?? new Date();
  const width = bucketSeconds(range);

  const conditions: string[] = ["metric = $1", "recorded_at >= $2", "recorded_at <= $3"];
  const params: unknown[] = [input.metric, from, to];

  if (input.integrationInstanceId) {
    params.push(input.integrationInstanceId);
    conditions.push(`integration_instance_id = $${params.length}`);
  } else if (input.integrationInstanceIds && input.integrationInstanceIds.length > 0) {
    params.push(input.integrationInstanceIds);
    conditions.push(`integration_instance_id = any($${params.length})`);
  }
  if (input.kind) {
    params.push(input.kind);
    conditions.push(`kind = $${params.length}`);
  }
  if (input.scopeId) {
    params.push(input.scopeId);
    conditions.push(`scope_id = $${params.length}`);
  }
  params.push(width);

  const rows = await query<{
    integration_instance_id: string;
    scope_id: string;
    bucket: string;
    avg_value: string;
    min_value: string;
    max_value: string;
    latest_value: string;
  }>(
    `select integration_instance_id,
            scope_id,
            (floor(extract(epoch from recorded_at) / $${params.length}) * $${params.length})::text as bucket,
            avg(value)::text as avg_value,
            min(value)::text as min_value,
            max(value)::text as max_value,
            (array_agg(value order by recorded_at desc))[1]::text as latest_value
       from metric_samples
      where ${conditions.join(" and ")}
      group by integration_instance_id, scope_id, bucket
      order by integration_instance_id, scope_id, bucket`,
    params,
  );

  const grouped = new Map<string, SeriesResult>();
  for (const row of rows) {
    const key = `${row.integration_instance_id}::${row.scope_id}`;
    let series = grouped.get(key);
    if (!series) {
      series = {
        integrationInstanceId: row.integration_instance_id,
        scopeId: row.scope_id,
        metric: input.metric,
        points: [],
        latest: null,
        min: null,
        max: null,
        avg: null,
      };
      grouped.set(key, series);
    }
    const avg = Number.parseFloat(row.avg_value);
    series.points.push({ t: Number.parseInt(row.bucket, 10) * 1000, v: avg });
    const rowMin = Number.parseFloat(row.min_value);
    const rowMax = Number.parseFloat(row.max_value);
    series.min = series.min === null ? rowMin : Math.min(series.min, rowMin);
    series.max = series.max === null ? rowMax : Math.max(series.max, rowMax);
    series.latest = Number.parseFloat(row.latest_value);
  }

  for (const series of grouped.values()) {
    if (series.points.length === 0) continue;
    const sum = series.points.reduce((acc, p) => acc + p.v, 0);
    series.avg = sum / series.points.length;
  }

  return [...grouped.values()];
}

/** Latest value of a metric for many scopes at once, for widget tiles. */
export async function readLatest(
  metric: string,
  options: {
    integrationInstanceIds?: string[];
    kind?: ResourceKind;
    sinceSeconds?: number;
  } = {},
): Promise<Array<{ integrationInstanceId: string; scopeId: string; value: number; at: Date }>> {
  const since = new Date(Date.now() - (options.sinceSeconds ?? 300) * 1000);
  const conditions = ["metric = $1", "recorded_at >= $2"];
  const params: unknown[] = [metric, since];
  if (options.integrationInstanceIds?.length) {
    params.push(options.integrationInstanceIds);
    conditions.push(`integration_instance_id = any($${params.length})`);
  }
  if (options.kind) {
    params.push(options.kind);
    conditions.push(`kind = $${params.length}`);
  }

  const rows = await query<{
    integration_instance_id: string;
    scope_id: string;
    value: number;
    recorded_at: Date;
  }>(
    `select distinct on (integration_instance_id, scope_id)
            integration_instance_id, scope_id, value, recorded_at
       from metric_samples
      where ${conditions.join(" and ")}
      order by integration_instance_id, scope_id, recorded_at desc`,
    params,
  );

  return rows.map((r) => ({
    integrationInstanceId: r.integration_instance_id,
    scopeId: r.scope_id,
    value: r.value,
    at: r.recorded_at,
  }));
}

/**
 * Aggregate a metric across every scope of a kind, for dashboard summary
 * tiles such as total CPU usage across all nodes.
 */
export async function readAggregate(
  metric: string,
  aggregation: "sum" | "avg" | "max" | "min" | "count",
  options: {
    integrationInstanceIds?: string[];
    kind?: ResourceKind;
    range: TimeRangeId;
  },
): Promise<Array<{ t: number; v: number }>> {
  const range = getTimeRange(options.range);
  const from = new Date(Date.now() - range.seconds * 1000);
  const width = bucketSeconds(range);
  const params: unknown[] = [metric, from, width];
  const conditions = ["metric = $1", "recorded_at >= $2"];

  if (options.integrationInstanceIds?.length) {
    params.push(options.integrationInstanceIds);
    conditions.push(`integration_instance_id = any($${params.length})`);
  }
  if (options.kind) {
    params.push(options.kind);
    conditions.push(`kind = $${params.length}`);
  }

  // `count` counts distinct scopes so "how many nodes" is meaningful.
  const projection =
    aggregation === "count"
      ? "count(distinct scope_id)::text"
      : `${aggregation}(value)::text`;

  const rows = await query<{ bucket: string; v: string }>(
    `select (floor(extract(epoch from recorded_at) / $3) * $3)::text as bucket,
            ${projection} as v
       from metric_samples
      where ${conditions.join(" and ")}
      group by bucket
      order by bucket`,
    params,
  );
  return rows.map((r) => ({
    t: Number.parseInt(r.bucket, 10) * 1000,
    v: Number.parseFloat(r.v),
  }));
}

/* ------------------------------------------------------------------------- */
/* Snapshots                                                                  */
/* ------------------------------------------------------------------------- */

/** Upsert the latest known state of every collected resource. */
export async function upsertSnapshots(
  integrationInstanceId: string,
  resources: NormalizedResource[],
  now: Date,
): Promise<void> {
  if (resources.length === 0) return;

  const COLUMNS = 10;
  const BATCH = 200;
  for (let i = 0; i < resources.length; i += BATCH) {
    const batch = resources.slice(i, i + BATCH);
    const values: unknown[] = [];
    const placeholders = batch.map((r, idx) => {
      const base = idx * COLUMNS;
      values.push(
        integrationInstanceId,
        r.kind,
        r.scopeId,
        r.name,
        r.parentScopeId ?? null,
        r.status,
        JSON.stringify(r.metrics),
        JSON.stringify(r.attributes ?? {}),
        JSON.stringify({ ...(r.details ?? {}), units: r.units ?? {} }),
        now,
      );
      const slots = Array.from({ length: COLUMNS }, (_, n) => `$${base + n + 1}`);
      return `(${slots.join(", ")})`;
    });
    await query(
      `insert into resource_snapshots
         (integration_instance_id, kind, scope_id, name, parent_scope_id, status, metrics, attributes, details, updated_at)
       values ${placeholders.join(",")}
       on conflict (integration_instance_id, kind, scope_id) do update
         set name = excluded.name,
             parent_scope_id = excluded.parent_scope_id,
             status = excluded.status,
             metrics = excluded.metrics,
             attributes = excluded.attributes,
             details = excluded.details,
             updated_at = excluded.updated_at`,
      values,
    );
  }
}

/**
 * Delete snapshots that were not refreshed in this cycle, which happens when a
 * node or guest disappears upstream. Kinds the upstream did not answer for are
 * left alone.
 */
export async function pruneSnapshots(
  integrationInstanceId: string,
  keepScopeKeys: string[],
  incompleteKinds: readonly ResourceKind[] = [],
): Promise<number> {
  const { rowCount } = await getPool().query(
    `delete from resource_snapshots
      where integration_instance_id = $1
        and (kind || ':' || scope_id) <> all($2::text[])
        and kind <> all($3::text[])`,
    [integrationInstanceId, keepScopeKeys, incompleteKinds],
  );
  return rowCount ?? 0;
}

export interface SnapshotRow {
  id: string;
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
  details: Record<string, unknown>;
  updated_at: Date;
}

export async function readSnapshots(options: {
  kinds?: ResourceKind[];
  moduleIds?: string[];
  integrationInstanceIds?: string[];
  scopeIds?: string[];
  search?: string;
  /** At most 500 rows unless `all` is set. */
  limit?: number;
  all?: boolean;
  offset?: number;
} = {}): Promise<{ rows: SnapshotRow[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (options.kinds?.length) {
    params.push(options.kinds);
    conditions.push(`s.kind = any($${params.length})`);
  }
  if (options.moduleIds?.length) {
    params.push(options.moduleIds);
    conditions.push(`i.module_id = any($${params.length})`);
  }
  if (options.integrationInstanceIds?.length) {
    params.push(options.integrationInstanceIds);
    conditions.push(`s.integration_instance_id = any($${params.length})`);
  }
  if (options.scopeIds?.length) {
    params.push(options.scopeIds);
    conditions.push(`s.scope_id = any($${params.length})`);
  }
  if (options.search) {
    params.push(`%${escapeLike(options.search)}%`);
    conditions.push(`(s.name ilike $${params.length} or s.scope_id ilike $${params.length})`);
  }

  const where = conditions.length ? `where ${conditions.join(" and ")}` : "";
  const limit = options.all ? "all" : Math.min(options.limit ?? 100, 500);
  const offset = options.offset ?? 0;

  const countRows = await query<{ total: string }>(
    `select count(*)::text as total
       from resource_snapshots s
       join integration_instances i on i.id = s.integration_instance_id
       ${where}`,
    params,
  );

  const rows = await query<SnapshotRow>(
    `select s.id, s.integration_instance_id, i.name as integration_name, i.module_id,
            s.kind, s.scope_id, s.name, s.parent_scope_id, s.status, s.metrics, s.attributes, s.details, s.updated_at
       from resource_snapshots s
       join integration_instances i on i.id = s.integration_instance_id
       ${where}
      order by s.kind, s.name
      limit ${limit} offset ${offset}`,
    params,
  );

  return { rows, total: Number.parseInt(countRows[0]?.total ?? "0", 10) };
}

/* ------------------------------------------------------------------------- */
/* Retention                                                                  */
/* ------------------------------------------------------------------------- */

/** Rows per statement: small enough to keep locks and transactions short. */
const PRUNE_BATCH = 20_000;
/** Upper bound per run, so a huge backlog is spread over several runs. */
const PRUNE_MAX_BATCHES = 500;

const TIME_COLUMN = {
  metric_samples: "recorded_at",
  events: "occurred_at",
  audit_log: "created_at",
} as const;

/** Delete rows past the retention time in batches. Returns how many were deleted. */
export async function pruneOlderThan(
  table: keyof typeof TIME_COLUMN,
  retentionDays: number,
): Promise<number> {
  const column = TIME_COLUMN[table];
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000);
  let total = 0;
  for (let i = 0; i < PRUNE_MAX_BATCHES; i += 1) {
    const { rowCount } = await getPool().query(
      `delete from ${table}
        where ctid = any(array(
          select ctid from ${table} where ${column} < $1 limit ${PRUNE_BATCH}))`,
      [cutoff],
    );
    total += rowCount ?? 0;
    if ((rowCount ?? 0) < PRUNE_BATCH) break;
  }
  return total;
}

/** Resolved alerts, including those whose rule or target no longer exists. */
export async function pruneResolvedAlerts(retentionDays: number): Promise<number> {
  const { rowCount } = await getPool().query(
    `delete from alerts where status = 'resolved' and resolved_at < $1`,
    [new Date(Date.now() - retentionDays * 86_400_000)],
  );
  return rowCount ?? 0;
}

/**
 * Size of the metrics table, shown in Settings. The row count is the planner's
 * estimate: counting a table with tens of millions of rows takes seconds.
 */
export async function metricsTableSize(): Promise<{ bytes: number; rows: number }> {
  const rows = await query<{ bytes: string; estimate: number }>(
    `select pg_total_relation_size(oid)::text as bytes, reltuples as estimate
       from pg_class where oid = 'metric_samples'::regclass`,
  );
  const bytes = Number.parseInt(rows[0]?.bytes ?? "0", 10);
  const estimate = Number(rows[0]?.estimate ?? -1);
  if (estimate >= 100_000) return { bytes, rows: estimate };
  // Small, or never analyzed: count, but stop before it gets expensive.
  const counted = await query<{ count: string }>(
    `select count(*)::text as count from (select 1 from metric_samples limit 200000) t`,
  );
  return { bytes, rows: Number.parseInt(counted[0]?.count ?? "0", 10) };
}
