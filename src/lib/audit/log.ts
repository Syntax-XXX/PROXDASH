import "server-only";
import { query } from "@/lib/db/pool";
import { currentClientIp } from "@/lib/net/peer";

/**
 * Audit logging.
 *
 * Every privileged action records who did what, to which object, and from
 * where. Secrets are never passed into `metadata`; callers pass only
 * non-sensitive identifiers and field names.
 */

export interface AuditInput {
  userId?: string | null;
  actorEmail?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
}

/** Keys whose values must never reach the audit trail. */
const REDACTED_KEYS = /pass|secret|token|credential|password|key/i;

function scrub(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => scrub(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = REDACTED_KEYS.test(k) ? "[redacted]" : scrub(v, depth + 1);
    }
    return out;
  }
  if (typeof value === "string" && value.length > 500) return `${value.slice(0, 500)}…`;
  return value;
}

export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    await query(
      `insert into audit_log (user_id, actor_email, action, target_type, target_id, metadata, ip_address)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        input.userId ?? null,
        input.actorEmail ?? null,
        input.action,
        input.targetType ?? null,
        input.targetId ?? null,
        JSON.stringify(scrub(input.metadata ?? {})),
        input.ipAddress ?? currentClientIp(),
      ],
    );
  } catch (err) {
    // Auditing must never break the operation it describes, but a failure is
    // itself worth knowing about.
    console.error(
      "[audit] failed to write entry:",
      err instanceof Error ? err.message : err,
    );
  }
}

export interface AuditRow {
  id: string;
  user_id: string | null;
  actor_email: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  metadata: Record<string, unknown>;
  ip_address: string | null;
  created_at: Date;
}

export async function listAuditLog(options: {
  limit?: number;
  offset?: number;
  action?: string;
} = {}): Promise<AuditRow[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (options.action) {
    params.push(`%${options.action}%`);
    conditions.push(`action ilike $${params.length}`);
  }
  const where = conditions.length ? `where ${conditions.join(" and ")}` : "";
  const limit = Math.min(options.limit ?? 50, 500);
  const offset = options.offset ?? 0;
  return query<AuditRow>(
    `select id, user_id, actor_email, action, target_type, target_id, metadata,
            ip_address, created_at
       from audit_log
       ${where}
      order by created_at desc
      limit ${limit} offset ${offset}`,
    params,
  );
}
