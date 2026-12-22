import type { Metadata } from "next";
import { PageShell, requirePageUser } from "@/components/layout/page-shell";
import { SettingsClient, type UserItem } from "./settings-client";
import { getSettings } from "@/lib/settings/service";
import { listChannels, NOTIFICATION_PROVIDERS } from "@/lib/alerts/notifications";
import { metricsTableSize } from "@/lib/metrics/store";
import { pollerStatus } from "@/lib/metrics/poller";
import { listAuditLog } from "@/lib/audit/log";
import { query } from "@/lib/db/pool";
import { roleHasPermission } from "@/lib/auth/password";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

/**
 * Settings page.
 *
 * Server-rendered so the audit log and user list arrive with the first paint.
 * The user tab is only built for accounts that may manage users.
 */
export default async function SettingsPage() {
  const user = await requirePageUser();
  const canEdit = roleHasPermission(user.role, "settings:write");
  const canManageUsers = roleHasPermission(user.role, "user:read");

  const [settings, channels, size, poller] = await Promise.all([
    getSettings(),
    listChannels(),
    metricsTableSize(),
    Promise.resolve(pollerStatus()),
  ]);

  const [users, audit] = canManageUsers
    ? await Promise.all([
        query<UserItem>(
          `select id, email, name, role, is_active as "isActive",
                  last_login_at as "lastLoginAt", created_at as "createdAt"
             from users order by created_at asc`,
        ).then((rows) =>
          rows.map((row) => ({
            ...row,
            lastLoginAt: row.lastLoginAt ? new Date(row.lastLoginAt).toISOString() : null,
            createdAt: new Date(row.createdAt).toISOString(),
          })),
        ),
        listAuditLog({ limit: 100 }),
      ])
    : [[], []];

  return (
    <PageShell
      title="Settings"
      description="Collection, notifications, access, and the audit trail."
    >
      <SettingsClient
        initial={{
          settings,
          storage: { metricsBytes: size.bytes, metricRows: size.rows },
          poller: {
            running: poller.running,
            cycle: poller.cycle,
            lastTickAt: poller.lastTick?.at ?? null,
            lastDurationMs: poller.lastResult?.durationMs ?? null,
            lastError: poller.lastError,
            intervalSeconds: settings.defaultPollIntervalSeconds,
          },
        }}
        channels={channels.map((c) => ({
          id: c.id,
          name: c.name,
          type: c.type,
          enabled: c.enabled,
          // An ntfy topic or webhook address works like a password.
          config: canEdit ? c.config : {},
          minSeverity: c.min_severity,
          credentialsSet: c.credentialsSet,
          lastDeliveryAt: c.last_delivery_at?.toISOString() ?? null,
          lastDeliveryError: c.last_delivery_error,
        }))}
        providers={NOTIFICATION_PROVIDERS.map((p) => ({
          type: p.type,
          name: p.name,
          description: p.description,
          icon: p.icon,
          configFields: p.configFields,
          credentialFields: p.credentialFields,
        }))}
        users={users}
        audit={audit.map((a) => ({
          id: a.id,
          action: a.action,
          actorEmail: a.actor_email,
          targetType: a.target_type,
          targetId: a.target_id,
          metadata: a.metadata,
          ipAddress: a.ip_address,
          createdAt: a.created_at.toISOString(),
        }))}
        canManageUsers={canManageUsers}
      />
    </PageShell>
  );
}
