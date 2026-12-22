import "server-only";
import { escapeLike, query } from "@/lib/db/pool";
import type { NormalizedEvent } from "@/lib/modules/types";

/**
 * Event feed.
 *
 * Integrations emit normalized events; this service deduplicates them so a
 * node that stays offline does not append one row per poll. A repeated
 * fingerprint inside the dedupe window is dropped rather than stored again.
 */

const DEDUPE_WINDOW_MINUTES = 30;

export interface EventRow {
  id: string;
  integration_instance_id: string | null;
  integration_name: string | null;
  module_id: string | null;
  severity: string;
  category: string;
  title: string;
  message: string | null;
  scope_id: string | null;
  metadata: Record<string, unknown>;
  occurred_at: Date;
}

export async function recordEvents(
  integrationInstanceId: string | null,
  events: NormalizedEvent[],
): Promise<number> {
  if (events.length === 0) return 0;
  let written = 0;

  for (const event of events) {
    if (event.fingerprint) {
      const existing = await query<{ id: string }>(
        `select id from events
          where fingerprint = $1
            and integration_instance_id is not distinct from $3
            and occurred_at > now() - ($2::text || ' minutes')::interval
          limit 1`,
        [event.fingerprint, String(DEDUPE_WINDOW_MINUTES), integrationInstanceId],
      );
      if (existing.length > 0) continue;
    }
    await query(
      `insert into events
         (integration_instance_id, severity, category, title, message, scope_id, metadata, fingerprint, occurred_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        integrationInstanceId,
        event.severity,
        event.category,
        event.title,
        event.message ?? null,
        event.scopeId ?? null,
        JSON.stringify(event.metadata ?? {}),
        event.fingerprint ?? null,
        event.occurredAt ?? new Date(),
      ],
    );
    written += 1;
  }
  return written;
}

/** Record a system-level event not tied to an integration. */
export async function recordSystemEvent(
  event: Omit<NormalizedEvent, "category"> & { category?: NormalizedEvent["category"] },
): Promise<void> {
  await recordEvents(null, [{ ...event, category: event.category ?? "system" }]);
}

export async function readEvents(options: {
  severities?: string[];
  categories?: string[];
  integrationInstanceIds?: string[];
  moduleIds?: string[];
  search?: string;
  since?: Date;
  limit?: number;
  offset?: number;
} = {}): Promise<{ rows: EventRow[]; total: number }> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (options.severities?.length) {
    params.push(options.severities);
    conditions.push(`e.severity = any($${params.length})`);
  }
  if (options.categories?.length) {
    params.push(options.categories);
    conditions.push(`e.category = any($${params.length})`);
  }
  if (options.integrationInstanceIds?.length) {
    params.push(options.integrationInstanceIds);
    conditions.push(`e.integration_instance_id = any($${params.length})`);
  }
  if (options.moduleIds?.length) {
    params.push(options.moduleIds);
    conditions.push(`i.module_id = any($${params.length})`);
  }
  if (options.search) {
    params.push(`%${escapeLike(options.search)}%`);
    conditions.push(
      `(e.title ilike $${params.length} or coalesce(e.message, '') ilike $${params.length})`,
    );
  }
  if (options.since) {
    params.push(options.since);
    conditions.push(`e.occurred_at >= $${params.length}`);
  }

  const where = conditions.length ? `where ${conditions.join(" and ")}` : "";
  const limit = Math.min(options.limit ?? 50, 200);
  const offset = options.offset ?? 0;

  const countRows = await query<{ total: string }>(
    `select count(*)::text as total
       from events e
       left join integration_instances i on i.id = e.integration_instance_id
       ${where}`,
    params,
  );

  const rows = await query<EventRow>(
    `select e.id, e.integration_instance_id, i.name as integration_name, i.module_id,
            e.severity, e.category, e.title, e.message, e.scope_id, e.metadata, e.occurred_at
       from events e
       left join integration_instances i on i.id = e.integration_instance_id
       ${where}
      order by e.occurred_at desc
      limit ${limit} offset ${offset}`,
    params,
  );

  return { rows, total: Number.parseInt(countRows[0]?.total ?? "0", 10) };
}

/** Counts per severity inside a window, for the dashboard summary tile. */
export async function eventCounts(since: Date): Promise<Record<string, number>> {
  const rows = await query<{ severity: string; count: string }>(
    `select severity, count(*)::text as count
       from events
      where occurred_at >= $1
      group by severity`,
    [since],
  );
  const out: Record<string, number> = { info: 0, warning: 0, error: 0, critical: 0 };
  for (const row of rows) out[row.severity] = Number.parseInt(row.count, 10);
  return out;
}
