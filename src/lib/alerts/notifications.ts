import "server-only";
import { decryptJson, encryptJson } from "@/lib/crypto/secrets";
import { query } from "@/lib/db/pool";
import { NotFoundError } from "@/lib/modules/integrations";
import { encodeHeader } from "./smtp";

/**
 * Notification delivery.
 *
 * Providers are registered here and selected by the channel's `type`. Adding a
 * new provider means adding an entry to `PROVIDERS`; the alert engine and the
 * settings UI pick it up automatically.
 *
 * Delivery is best-effort: a failing channel records its error and must never
 * break alert evaluation or the polling loop.
 */

export const SEVERITY_ORDER: Record<string, number> = {
  info: 0,
  warning: 1,
  error: 2,
  critical: 3,
};

export interface NotificationPayload {
  title: string;
  message: string;
  severity: string;
  status: "firing" | "resolved";
  targetKind?: string;
  scopeId?: string | null;
  value?: number | null;
  threshold?: number | null;
  integrationName?: string | null;
  timestamp: Date;
}

export interface ChannelFieldDescriptor {
  name: string;
  label: string;
  type: "text" | "password" | "url" | "number" | "boolean" | "select";
  required?: boolean;
  secret?: boolean;
  placeholder?: string;
  help?: string;
  options?: ReadonlyArray<{ value: string; label: string }>;
  default?: string | number | boolean;
}

export interface NotificationProvider {
  type: string;
  name: string;
  description: string;
  icon: string;
  configFields: ChannelFieldDescriptor[];
  credentialFields: ChannelFieldDescriptor[];
  send(
    config: Record<string, unknown>,
    credentials: Record<string, unknown>,
    payload: NotificationPayload,
  ): Promise<{ ok: boolean; error?: string }>;
}

/* ------------------------------------------------------------------------- */
/* Providers                                                                  */
/* ------------------------------------------------------------------------- */

const SEVERITY_COLOR: Record<string, number> = {
  info: 0x3b82f6,
  warning: 0xf59e0b,
  error: 0xf97316,
  critical: 0xef4444,
};

/**
 * Discord incoming webhook.
 * https://discord.com/developers/docs/resources/webhook#execute-webhook
 *
 * `allowed_mentions` is pinned to an empty parse list so a crafted alert title
 * can never ping @everyone or a role.
 */
const discordProvider: NotificationProvider = {
  type: "discord",
  name: "Discord",
  description: "Post alerts to a Discord channel through an incoming webhook.",
  icon: "MessageSquare",
  configFields: [],
  credentialFields: [
    {
      name: "webhookUrl",
      label: "Webhook URL",
      type: "password",
      secret: true,
      required: true,
      placeholder: "https://discord.com/api/webhooks/…",
      help: "Channel settings → Integrations → Webhooks. Stored encrypted.",
    },
  ],
  async send(_config, credentials, payload) {
    const url = String(credentials.webhookUrl ?? "");
    if (!url) return { ok: false, error: "Webhook URL is not configured." };
    const prefix = payload.status === "resolved" ? "✅ Resolved" : "🚨 Alert";
    const body = {
      content: `${prefix}: **${payload.title}**`,
      embeds: [
        {
          title: payload.title,
          description: payload.message,
          color:
            payload.status === "resolved"
              ? 0x22c55e
              : (SEVERITY_COLOR[payload.severity] ?? 0x6b7280),
          fields: [
            ...(payload.integrationName
              ? [{ name: "Integration", value: payload.integrationName, inline: true }]
              : []),
            { name: "Severity", value: payload.severity, inline: true },
            { name: "Target", value: `${payload.targetKind ?? "resource"} ${payload.scopeId ?? ""}`.trim(), inline: true },
          ],
          timestamp: payload.timestamp.toISOString(),
        },
      ],
      // Never allow the message body to trigger mentions.
      allowed_mentions: { parse: [] },
    };
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get("retry-after") ?? "1");
        return { ok: false, error: `Discord rate limited; retry after ${retryAfter}s.` };
      }
      if (!res.ok) {
        return { ok: false, error: `Discord responded with HTTP ${res.status}.` };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Request failed" };
    }
  },
};

/** ntfy — a simple HTTP publish API: POST the body to `{server}/{topic}`. */
const ntfyProvider: NotificationProvider = {
  type: "ntfy",
  name: "ntfy",
  description: "Push notifications through an ntfy server.",
  icon: "Bell",
  configFields: [
    {
      name: "server",
      label: "Server",
      type: "url",
      default: "https://ntfy.sh",
      placeholder: "https://ntfy.sh",
    },
    {
      name: "topic",
      label: "Topic",
      type: "text",
      required: true,
      placeholder: "my-infra-alerts",
      help: "Treat the topic name as a shared secret; anyone who knows it can read and publish.",
    },
  ],
  credentialFields: [
    {
      name: "accessToken",
      label: "Access token",
      type: "password",
      secret: true,
      help: "Optional, for servers that require authentication.",
    },
  ],
  async send(config, credentials, payload) {
    const server = String(config.server ?? "https://ntfy.sh").replace(/\/+$/, "");
    const topic = String(config.topic ?? "");
    if (!topic) return { ok: false, error: "Topic is not configured." };
    const headers: Record<string, string> = {
      // Header values must be ASCII; ntfy decodes RFC 2047 words.
      Title: encodeHeader(payload.title.slice(0, 200)),
      Priority: payload.severity === "critical" ? "5" : payload.severity === "error" ? "4" : "3",
      Tags: payload.status === "resolved" ? "white_check_mark" : "rotating_light",
    };
    const token = credentials.accessToken;
    if (typeof token === "string" && token.length > 0) {
      headers.Authorization = `Bearer ${token}`;
    }
    try {
      const res = await fetch(`${server}/${encodeURIComponent(topic)}`, {
        method: "POST",
        headers,
        body: payload.message,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return { ok: false, error: `ntfy responded with HTTP ${res.status}.` };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Request failed" };
    }
  },
};

/** Generic JSON webhook, for anything that is not covered above. */
const webhookProvider: NotificationProvider = {
  type: "webhook",
  name: "Custom webhook",
  description: "POST a JSON payload to any HTTPS endpoint.",
  icon: "Webhook",
  configFields: [
    { name: "url", label: "Endpoint URL", type: "url", required: true, placeholder: "https://example.com/alerts" },
  ],
  credentialFields: [
    {
      name: "bearerToken",
      label: "Bearer token",
      type: "password",
      secret: true,
      help: "Optional. Sent as an Authorization header.",
    },
  ],
  async send(config, credentials, payload) {
    const url = String(config.url ?? "");
    if (!url) return { ok: false, error: "URL is not configured." };
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const token = credentials.bearerToken;
    if (typeof token === "string" && token.length > 0) {
      headers.Authorization = `Bearer ${token}`;
    }
    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          event: payload.status === "resolved" ? "alert.resolved" : "alert.firing",
          severity: payload.severity,
          title: payload.title,
          message: payload.message,
          target: { kind: payload.targetKind, id: payload.scopeId },
          value: payload.value,
          threshold: payload.threshold,
          integration: payload.integrationName,
          timestamp: payload.timestamp.toISOString(),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return { ok: false, error: `Endpoint responded with HTTP ${res.status}.` };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Request failed" };
    }
  },
};

/**
 * Email over SMTP.
 *
 * Implemented by talking the SMTP protocol directly over `node:net`/`node:tls`
 * rather than pulling in a mail library. Supports implicit TLS (port 465) and
 * STARTTLS (port 587), which covers essentially every provider.
 */
const emailProvider: NotificationProvider = {
  type: "email",
  name: "Email",
  description: "Send alerts by email over SMTP.",
  icon: "Mail",
  configFields: [
    { name: "host", label: "SMTP host", type: "text", required: true, placeholder: "smtp.example.com" },
    { name: "port", label: "Port", type: "number", default: 587 },
    {
      name: "security",
      label: "Encryption",
      type: "select",
      default: "starttls",
      options: [
        { value: "starttls", label: "STARTTLS (587)" },
        { value: "tls", label: "Implicit TLS (465)" },
        { value: "none", label: "None (not recommended)" },
      ],
    },
    { name: "from", label: "From address", type: "text", required: true, placeholder: "infra@example.com" },
    { name: "to", label: "Recipients", type: "text", required: true, placeholder: "ops@example.com, oncall@example.com", help: "Comma-separated." },
  ],
  credentialFields: [
    { name: "username", label: "SMTP username", type: "text" },
    { name: "password", label: "SMTP password", type: "password", secret: true },
  ],
  async send(config, credentials, payload) {
    const host = String(config.host ?? "");
    const from = String(config.from ?? "");
    const recipients = String(config.to ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!host || !from || recipients.length === 0) {
      return { ok: false, error: "SMTP host, from address, and at least one recipient are required." };
    }
    const port = Number(config.port ?? 587) || 587;
    const security = String(config.security ?? "starttls");

    const subject = `${payload.status === "resolved" ? "[Resolved] " : "[Alert] "}${payload.title}`;
    const body = [
      payload.message,
      "",
      `Severity: ${payload.severity}`,
      payload.integrationName ? `Integration: ${payload.integrationName}` : "",
      `Target: ${payload.targetKind ?? ""} ${payload.scopeId ?? ""}`.trim(),
      `Time: ${payload.timestamp.toISOString()}`,
      "",
      "— Modular Infrastructure Dashboard",
    ]
      .filter(Boolean)
      .join("\r\n");

    try {
      const { sendMail } = await import("./smtp");
      await sendMail({
        host,
        port,
        security: security as "starttls" | "tls" | "none",
        from,
        recipients,
        subject,
        body,
        username: typeof credentials.username === "string" ? credentials.username : undefined,
        password: typeof credentials.password === "string" ? credentials.password : undefined,
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "SMTP delivery failed" };
    }
  },
};

export const NOTIFICATION_PROVIDERS: NotificationProvider[] = [
  discordProvider,
  ntfyProvider,
  emailProvider,
  webhookProvider,
];

export function getNotificationProvider(type: string): NotificationProvider | undefined {
  return NOTIFICATION_PROVIDERS.find((p) => p.type === type);
}

/* ------------------------------------------------------------------------- */
/* Delivery                                                                   */
/* ------------------------------------------------------------------------- */

export interface ChannelRow {
  id: string;
  name: string;
  type: string;
  enabled: boolean;
  config: Record<string, unknown>;
  credentials_encrypted: string | null;
  min_severity: string;
  last_delivery_at: Date | null;
  last_delivery_error: string | null;
}

/** Deliver one payload to every enabled channel that meets its threshold. */
export async function dispatchNotifications(
  payload: NotificationPayload,
): Promise<Array<{ channelId: string; ok: boolean; error?: string }>> {
  const channels = await query<ChannelRow>(
    `select id, name, type, enabled, config, credentials_encrypted, min_severity,
            last_delivery_at, last_delivery_error
       from notification_channels where enabled = true`,
  );

  const results: Array<{ channelId: string; ok: boolean; error?: string }> = [];
  for (const channel of channels) {
    if (
      (SEVERITY_ORDER[payload.severity] ?? 0) <
      (SEVERITY_ORDER[channel.min_severity] ?? 1)
    ) {
      continue;
    }
    const provider = getNotificationProvider(channel.type);
    if (!provider) continue;

    let credentials: Record<string, unknown> = {};
    if (channel.credentials_encrypted) {
      try {
        credentials = decryptJson<Record<string, unknown>>(channel.credentials_encrypted);
      } catch {
        credentials = {};
      }
    }

    const result = await provider.send(channel.config ?? {}, credentials, payload);
    results.push({ channelId: channel.id, ...result });
    await query(
      `update notification_channels
          set last_delivery_at = now(), last_delivery_error = $2, updated_at = now()
        where id = $1`,
      [channel.id, result.ok ? null : (result.error ?? "Unknown error")],
    );
  }
  return results;
}

/** Send a test notification, used by the "Test" button in settings. */
export async function testChannel(channelId: string): Promise<{ ok: boolean; error?: string }> {
  const rows = await query<ChannelRow>(
    `select id, name, type, enabled, config, credentials_encrypted, min_severity,
            last_delivery_at, last_delivery_error
       from notification_channels where id = $1`,
    [channelId],
  );
  const channel = rows[0];
  if (!channel) return { ok: false, error: "Notification channel not found." };
  const provider = getNotificationProvider(channel.type);
  if (!provider) return { ok: false, error: `Unknown channel type: ${channel.type}` };

  let credentials: Record<string, unknown> = {};
  if (channel.credentials_encrypted) {
    try {
      credentials = decryptJson<Record<string, unknown>>(channel.credentials_encrypted);
    } catch {
      return { ok: false, error: "Stored credentials could not be decrypted." };
    }
  }

  const result = await provider.send(channel.config ?? {}, credentials, {
    title: "Test notification",
    message: `This is a test message from the Modular Infrastructure Dashboard, sent to the "${channel.name}" channel.`,
    severity: "info",
    status: "firing",
    targetKind: "test",
    scopeId: null,
    timestamp: new Date(),
  });

  await query(
    `update notification_channels
        set last_delivery_at = now(), last_delivery_error = $2, updated_at = now()
      where id = $1`,
    [channel.id, result.ok ? null : (result.error ?? "Unknown error")],
  );
  return result;
}

export async function createChannel(input: {
  name: string;
  type: string;
  config: Record<string, unknown>;
  credentials: Record<string, unknown>;
  minSeverity?: string;
  enabled?: boolean;
}): Promise<ChannelRow> {
  const rows = await query<ChannelRow>(
    `insert into notification_channels
       (name, type, config, credentials_encrypted, min_severity, enabled)
     values ($1, $2, $3, $4, $5, $6)
     returning *`,
    [
      input.name,
      input.type,
      JSON.stringify(input.config),
      encryptJson(input.credentials),
      input.minSeverity ?? "warning",
      input.enabled ?? true,
    ],
  );
  return rows[0];
}

export async function updateChannel(
  id: string,
  input: {
    name?: string;
    config?: Record<string, unknown>;
    credentials?: Record<string, unknown>;
    minSeverity?: string;
    enabled?: boolean;
  },
): Promise<void> {
  const existing = await query<ChannelRow>(
    `select * from notification_channels where id = $1`,
    [id],
  );
  const current = existing[0];
  if (!current) throw new NotFoundError("Notification channel not found.");

  let credentials = current.credentials_encrypted;
  if (input.credentials && Object.keys(input.credentials).length > 0) {
    // Merge so omitting an unchanged secret preserves the stored value.
    let merged: Record<string, unknown> = {};
    if (current.credentials_encrypted) {
      try {
        merged = decryptJson<Record<string, unknown>>(current.credentials_encrypted);
      } catch {
        merged = {};
      }
    }
    credentials = encryptJson({ ...merged, ...input.credentials });
  }

  await query(
    `update notification_channels
        set name = $2, config = $3, credentials_encrypted = $4,
            min_severity = $5, enabled = $6, updated_at = now()
      where id = $1`,
    [
      id,
      input.name ?? current.name,
      JSON.stringify(input.config ?? current.config),
      credentials,
      input.minSeverity ?? current.min_severity,
      input.enabled ?? current.enabled,
    ],
  );
}

export async function deleteChannel(id: string): Promise<void> {
  await query(`delete from notification_channels where id = $1`, [id]);
}

export async function listChannels(): Promise<
  Array<Omit<ChannelRow, "credentials_encrypted"> & { credentialsSet: Record<string, boolean> }>
> {
  const rows = await query<ChannelRow>(
    `select id, name, type, enabled, config, credentials_encrypted, min_severity,
            last_delivery_at, last_delivery_error
       from notification_channels order by name`,
  );
  return rows.map((row) => {
    let creds: Record<string, unknown> = {};
    if (row.credentials_encrypted) {
      try {
        creds = decryptJson<Record<string, unknown>>(row.credentials_encrypted);
      } catch {
        creds = {};
      }
    }
    const provider = getNotificationProvider(row.type);
    const credentialsSet: Record<string, boolean> = {};
    for (const field of provider?.credentialFields ?? []) {
      credentialsSet[field.name] =
        typeof creds[field.name] === "string" && String(creds[field.name]).length > 0;
    }
    const { credentials_encrypted: _omit, ...rest } = row;
    void _omit;
    return { ...rest, credentialsSet };
  });
}
