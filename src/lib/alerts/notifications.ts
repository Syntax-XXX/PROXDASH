import "server-only";
import { decryptJson, encryptJson } from "@/lib/crypto/secrets";
import { query } from "@/lib/db/pool";
import { NotFoundError, ValidationError } from "@/lib/modules/integrations";
import { mergeCredentials } from "@/lib/modules/stored-secrets";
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
  /**
   * Configuration that decides where the stored secrets are sent, or how well
   * they are protected on the way. Changing it requires entering them again.
   */
  addressFields: string[];
  send(
    config: Record<string, unknown>,
    credentials: Record<string, unknown>,
    payload: NotificationPayload,
  ): Promise<{ ok: boolean; error?: string }>;
}

/* ------------------------------------------------------------------------- */
/* Providers                                                                  */
/* ------------------------------------------------------------------------- */

/**
 * Describe a failed request. The message of an invalid URL contains the URL, and
 * a Discord webhook URL is a secret, so messages are never passed on as they are.
 */
function requestError(err: unknown): string {
  if (!(err instanceof Error)) return "Request failed.";
  if (err.name === "TimeoutError") return "No answer within 10 seconds.";
  const code = (err.cause as { code?: unknown } | undefined)?.code;
  return typeof code === "string" ? `Request failed (${code}).` : "Request failed.";
}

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
  addressFields: [],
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
      return { ok: false, error: requestError(err) };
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
  addressFields: ["server"],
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
      return { ok: false, error: requestError(err) };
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
  addressFields: ["url"],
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
      return { ok: false, error: requestError(err) };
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
  addressFields: ["host", "port", "security"],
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

/** Check a channel form and drop fields the provider does not know. */
function validateChannel(
  provider: NotificationProvider,
  input: { config: Record<string, unknown>; credentials: Record<string, unknown> },
): Record<string, unknown> {
  const errors: Record<string, string> = {};
  const config: Record<string, unknown> = {};
  const check = (field: ChannelFieldDescriptor, raw: unknown): unknown => {
    const value = raw === "" || raw === null || raw === undefined ? field.default : raw;
    if (value === undefined) {
      if (field.required) errors[field.name] = `${field.label} is required.`;
      return undefined;
    }
    if (field.type === "number") {
      const number = Number(value);
      if (!Number.isInteger(number) || number < 1 || number > 65535) {
        errors[field.name] = `${field.label} must be a number between 1 and 65535.`;
      }
      return number;
    }
    if (field.options && !field.options.some((option) => option.value === value)) {
      errors[field.name] = `${field.label}: unknown value.`;
    }
    if (field.type === "url" || field.name === "webhookUrl") {
      const url = URL.canParse(String(value)) ? new URL(String(value)) : null;
      if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
        errors[field.name] = `${field.label} must be a complete http(s) address without a login.`;
      }
    }
    return typeof value === "string" ? value.trim() : value;
  };
  for (const field of provider.configFields) {
    const value = check(field, input.config[field.name]);
    if (value !== undefined) config[field.name] = value;
  }
  for (const field of provider.credentialFields) check(field, input.credentials[field.name]);
  if (Object.keys(errors).length > 0) throw new ValidationError(errors);
  return config;
}

const UNREADABLE =
  "Stored credentials could not be decrypted. Check APP_ENCRYPTION_KEY, or enter them again.";

/** Stored credentials of a channel, or null when no known key decrypts them. */
function readCredentials(channel: ChannelRow): Record<string, unknown> | null {
  if (!channel.credentials_encrypted) return {};
  try {
    return decryptJson<Record<string, unknown>>(channel.credentials_encrypted);
  } catch {
    return null;
  }
}

/** Waits between attempts, so a short outage does not swallow an alert. */
const RETRY_DELAYS_MS = [3_000, 15_000];

/** Deliver one payload to every enabled channel that meets its threshold. */
export async function dispatchNotifications(
  payload: NotificationPayload,
  retryDelaysMs: readonly number[] = RETRY_DELAYS_MS,
): Promise<Array<{ channelId: string; ok: boolean; error?: string }>> {
  const channels = await query<ChannelRow>(
    `select id, name, type, enabled, config, credentials_encrypted, min_severity,
            last_delivery_at, last_delivery_error
       from notification_channels where enabled = true`,
  );
  const wanted = channels.filter(
    (channel) =>
      (SEVERITY_ORDER[payload.severity] ?? 0) >= (SEVERITY_ORDER[channel.min_severity] ?? 1),
  );

  // In parallel: a slow channel must not delay the others.
  return Promise.all(
    wanted.map(async (channel) => {
      const result = await deliver(channel, payload, retryDelaysMs).catch((err: unknown) => ({
        ok: false,
        error: requestError(err),
      }));
      await recordDelivery(channel.id, result).catch(() => undefined);
      return { channelId: channel.id, ...result };
    }),
  );
}

async function deliver(
  channel: ChannelRow,
  payload: NotificationPayload,
  retryDelaysMs: readonly number[],
): Promise<{ ok: boolean; error?: string }> {
  const provider = getNotificationProvider(channel.type);
  if (!provider) return { ok: false, error: `Unknown channel type: ${channel.type}` };
  const credentials = readCredentials(channel);
  if (!credentials) return { ok: false, error: UNREADABLE };

  let result = await provider.send(channel.config ?? {}, credentials, payload);
  for (const delay of retryDelaysMs) {
    if (result.ok) break;
    await new Promise((resolve) => setTimeout(resolve, delay));
    result = await provider.send(channel.config ?? {}, credentials, payload);
  }
  return result;
}

async function recordDelivery(id: string, result: { ok: boolean; error?: string }): Promise<void> {
  await query(
    `update notification_channels
        set last_delivery_at = case when $2::text is null then now() else last_delivery_at end,
            last_delivery_error = $2
      where id = $1`,
    [id, result.ok ? null : (result.error ?? "Unknown error")],
  );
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

  const credentials = readCredentials(channel);
  if (!credentials) return { ok: false, error: UNREADABLE };

  const result = await provider.send(channel.config ?? {}, credentials, {
    title: "Test notification",
    message: `This is a test message from the Modular Infrastructure Dashboard, sent to the "${channel.name}" channel.`,
    severity: "info",
    status: "firing",
    targetKind: "test",
    scopeId: null,
    timestamp: new Date(),
  });

  await recordDelivery(channel.id, result);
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
  const provider = getNotificationProvider(input.type);
  if (!provider) throw new ValidationError({ type: "Unknown notification provider." });
  const config = validateChannel(provider, input);
  const rows = await query<ChannelRow>(
    `insert into notification_channels
       (name, type, config, credentials_encrypted, min_severity, enabled)
     values ($1, $2, $3, $4, $5, $6)
     returning *`,
    [
      input.name,
      input.type,
      JSON.stringify(config),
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

  let config: Record<string, unknown> | null = null;
  let credentials: string | null = null;
  const provider = getNotificationProvider(current.type);
  if (provider && (input.config || input.credentials)) {
    const wanted = input.config ?? current.config;
    const address = (from: Record<string, unknown>) =>
      provider.addressFields.map((name) => {
        const fallback = provider.configFields.find((f) => f.name === name)?.default;
        return String(from[name] || (fallback ?? "")).trim();
      });
    const merged = mergeCredentials({
      fields: provider.credentialFields,
      stored: readCredentials(current) ?? {},
      submitted: input.credentials,
      redirected: address(current.config).join("\n") !== address(wanted).join("\n"),
    });
    if (!merged.ok) throw new ValidationError(merged.errors);
    config = validateChannel(provider, { config: wanted, credentials: merged.credentials });
    if (input.credentials) credentials = encryptJson(merged.credentials);
  }

  await query(
    `update notification_channels
        set name = $2, config = coalesce($3, config),
            credentials_encrypted = coalesce($4, credentials_encrypted),
            min_severity = $5, enabled = $6, updated_at = now()
      where id = $1`,
    [
      id,
      input.name ?? current.name,
      config && JSON.stringify(config),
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
    const creds = readCredentials(row) ?? {};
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
