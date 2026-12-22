import "server-only";
import type {
  CollectedSnapshot,
  HealthReport,
  IntegrationProvider,
  ModuleManifest,
  ProviderContext,
  ValidationResult,
} from "@/lib/modules/types";

/**
 * Reference integration — "Example HTTP endpoint".
 *
 * This module exists to document the provider interface with a small, complete
 * implementation. It performs a real HTTP request and reports real latency; it
 * does not fabricate monitoring values. It is registered but disabled by
 * default, so a fresh install is not cluttered with a demo integration.
 *
 * Read this file alongside docs/INTEGRATION_GUIDE.md when building a new
 * integration.
 */

const manifest: ModuleManifest = {
  id: "example-http",
  name: "Example HTTP endpoint",
  version: "1.0.0",
  description:
    "Reference implementation of the integration interface. Probes an HTTP endpoint and records response latency.",
  author: "Core Team",
  icon: "Plug",
  category: "custom",
  capabilities: ["metrics", "history", "events", "read-only"],
  configFields: [
    {
      name: "url",
      label: "Endpoint URL",
      type: "url",
      required: true,
      placeholder: "https://example.com/health",
      help: "Must return a 2xx status for the endpoint to be considered healthy.",
    },
    {
      name: "method",
      label: "HTTP method",
      type: "select",
      default: "GET",
      options: [
        { value: "GET", label: "GET" },
        { value: "HEAD", label: "HEAD" },
      ],
    },
    {
      name: "expectedStatus",
      label: "Expected status",
      type: "number",
      default: 200,
      help: "Any other status marks the endpoint as degraded.",
    },
  ],
  credentialFields: [
    {
      name: "bearerToken",
      label: "Bearer token",
      type: "password",
      secret: true,
      help: "Optional. Sent as an Authorization header. Stored encrypted.",
    },
  ],
  defaultPollIntervalSeconds: 60,
};

function readConfig(ctx: ProviderContext) {
  return {
    url: String(ctx.config.url ?? "").trim(),
    method: ctx.config.method === "HEAD" ? "HEAD" : "GET",
    expectedStatus: Number(ctx.config.expectedStatus ?? 200) || 200,
  };
}

function authHeaders(ctx: ProviderContext): Record<string, string> {
  const token = ctx.credentials.bearerToken;
  return typeof token === "string" && token.length > 0
    ? { Authorization: `Bearer ${token}` }
    : {};
}

function validateConfig(input: {
  config: Record<string, unknown>;
  credentials: Record<string, unknown>;
}): ValidationResult {
  const errors: Record<string, string> = {};
  const url = String(input.config.url ?? "").trim();
  if (!url) {
    errors.url = "A URL is required.";
  } else {
    try {
      const parsed = new URL(url);
      if (!["http:", "https:"].includes(parsed.protocol)) {
        errors.url = "Only http and https URLs are supported.";
      }
    } catch {
      errors.url = "That is not a valid URL.";
    }
  }
  return { ok: Object.keys(errors).length === 0, errors };
}

async function probe(ctx: ProviderContext): Promise<HealthReport> {
  const cfg = readConfig(ctx);
  const started = Date.now();
  try {
    const response = await fetch(cfg.url, {
      method: cfg.method,
      headers: authHeaders(ctx),
      signal: AbortSignal.timeout(10_000),
      redirect: "follow",
    });
    const latencyMs = Date.now() - started;
    const ok = response.status === cfg.expectedStatus;
    return {
      status: ok ? "healthy" : "degraded",
      message: ok
        ? `${cfg.method} ${cfg.url} returned ${response.status} in ${latencyMs}ms.`
        : `${cfg.method} ${cfg.url} returned ${response.status}, expected ${cfg.expectedStatus}.`,
      latencyMs,
      details: { statusCode: response.status },
    };
  } catch (err) {
    return {
      status: "unreachable",
      message: err instanceof Error ? err.message : "Request failed",
      latencyMs: Date.now() - started,
    };
  }
}

async function collect(ctx: ProviderContext): Promise<CollectedSnapshot> {
  const health = await probe(ctx);
  const latency = health.latencyMs ?? 0;
  const statusCode = health.details?.statusCode;

  return {
    // A single synthetic "endpoint" resource keeps the example simple. A real
    // integration would enumerate the upstream service's objects here.
    resources: [
      {
        kind: "node",
        scopeId: "endpoint",
        name: new URL(readConfig(ctx).url).host,
        parentScopeId: null,
        status: health.status === "healthy" ? "online" : "offline",
        // Only report what the probe actually measured. The endpoint has no
        // uptime counter of its own, so no `uptime` key is emitted — reporting
        // a literal 0 would claim the host just rebooted.
        metrics: {
          response_latency: latency,
          ...(typeof statusCode === "number" ? { http_status: statusCode } : {}),
        },
        units: { response_latency: "ms" },
        attributes: { ip_address: new URL(readConfig(ctx).url).hostname },
        details: { healthStatus: health.status },
      },
    ],
    // No integration-level rollup metric is emitted: with a single endpoint,
    // `response_latency` on the resource already carries the reading, and a
    // duplicate under `__integration__` would just double the chart series.
    events:
      health.status === "healthy"
        ? []
        : [
            {
              severity: "warning",
              category: "integration",
              title: `Endpoint ${ctx.instanceName} is ${health.status}`,
              message: health.message,
              fingerprint: `example-http:${ctx.instanceId}:${health.status}`,
            },
          ],
  };
}

export const exampleModule: IntegrationProvider = {
  manifest,
  validateConfig,
  redirectsSecrets: (before, after) => before.url !== after.url,
  testConnection: probe,
  checkHealth: probe,
  collect,
  widgets: [
    {
      id: "example-http.latency",
      title: "Example endpoint latency",
      description: "Response latency of the reference HTTP integration.",
      defaultSize: { w: 4, h: 3 },
      minSize: { w: 3, h: 3 },
    },
  ],
  navigation: [],
};
