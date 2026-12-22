import "server-only";
import { query } from "@/lib/db/pool";
import { NotFoundError } from "@/lib/modules/integrations";

/**
 * Dashboard layout service.
 *
 * Layouts are stored as JSON per user. The shape is intentionally open: the
 * widget catalog lives in the frontend, so adding a widget type needs no
 * database change.
 */

export interface DashboardWidget {
  id: string;
  type: string;
  title?: string;
  /** Grid units, 12-column layout. */
  w: number;
  h: number;
  x: number;
  y: number;
  config: Record<string, unknown>;
}

export interface DashboardLayout {
  widgets: DashboardWidget[];
  columns?: number;
}

export interface DashboardRow {
  id: string;
  user_id: string;
  name: string;
  is_default: boolean;
  layout: DashboardLayout;
  created_at: Date;
  updated_at: Date;
}

export const DEFAULT_LAYOUT: DashboardLayout = {
  columns: 12,
  widgets: [
    { id: "w-health", type: "infrastructure-health", w: 4, h: 3, x: 0, y: 0, config: {} },
    { id: "w-nodes", type: "node-summary", w: 4, h: 3, x: 4, y: 0, config: {} },
    { id: "w-storage", type: "storage-summary", w: 4, h: 3, x: 8, y: 0, config: {} },
    { id: "w-cpu", type: "metric-chart", w: 6, h: 4, x: 0, y: 3, config: { metric: "cpu", kind: "node" } },
    { id: "w-mem", type: "metric-chart", w: 6, h: 4, x: 6, y: 3, config: { metric: "mem_used", kind: "node" } },
    { id: "w-net", type: "network-chart", w: 6, h: 4, x: 0, y: 7, config: {} },
    { id: "w-events", type: "recent-events", w: 3, h: 4, x: 6, y: 7, config: {} },
    { id: "w-alerts", type: "active-alerts", w: 3, h: 4, x: 9, y: 7, config: {} },
  ],
};

export async function listDashboards(userId: string): Promise<DashboardRow[]> {
  const rows = await query<DashboardRow>(
    `select id, user_id, name, is_default, layout, created_at, updated_at
       from dashboards where user_id = $1
      order by is_default desc, created_at asc`,
    [userId],
  );
  return rows;
}

/** The user's default dashboard, created on first access. */
export async function getDefaultDashboard(userId: string): Promise<DashboardRow> {
  const existing = await query<DashboardRow>(
    `select id, user_id, name, is_default, layout, created_at, updated_at
       from dashboards where user_id = $1
      order by is_default desc, created_at asc limit 1`,
    [userId],
  );
  if (existing[0]) return existing[0];
  return createDashboard(userId, { name: "Overview", isDefault: true });
}

export async function createDashboard(
  userId: string,
  input: { name: string; layout?: DashboardLayout; isDefault?: boolean },
): Promise<DashboardRow> {
  const countRows = await query<{ count: string }>(
    `select count(*)::text as count from dashboards where user_id = $1`,
    [userId],
  );
  const isFirst = Number.parseInt(countRows[0]?.count ?? "0", 10) === 0;

  const rows = await query<DashboardRow>(
    `insert into dashboards (user_id, name, is_default, layout)
     values ($1, $2, $3, $4)
     returning id, user_id, name, is_default, layout, created_at, updated_at`,
    [
      userId,
      input.name,
      input.isDefault ?? isFirst,
      JSON.stringify(input.layout ?? DEFAULT_LAYOUT),
    ],
  );
  return rows[0];
}

export async function updateDashboard(
  userId: string,
  id: string,
  input: { name?: string; layout?: DashboardLayout; isDefault?: boolean },
): Promise<DashboardRow> {
  // Scope every write by user id so one account cannot touch another's layout.
  const existing = await query<DashboardRow>(
    `select id, user_id, name, is_default, layout, created_at, updated_at
       from dashboards where id = $1 and user_id = $2`,
    [id, userId],
  );
  const current = existing[0];
  if (!current) throw new NotFoundError("Dashboard not found.");

  if (input.isDefault) {
    await query(`update dashboards set is_default = false where user_id = $1`, [userId]);
  }

  const rows = await query<DashboardRow>(
    `update dashboards
        set name = $3, layout = $4, is_default = $5, updated_at = now()
      where id = $1 and user_id = $2
      returning id, user_id, name, is_default, layout, created_at, updated_at`,
    [
      id,
      userId,
      input.name ?? current.name,
      JSON.stringify(input.layout ?? current.layout),
      input.isDefault ?? current.is_default,
    ],
  );
  return rows[0];
}

export async function deleteDashboard(userId: string, id: string): Promise<void> {
  await query(`delete from dashboards where id = $1 and user_id = $2`, [id, userId]);
}
