# Building an integration

An integration teaches the dashboard how to monitor one external service. The
core never learns anything vendor-specific: an integration maps its service onto
the normalized data model below, and every widget, chart, and alert rule then
works with it automatically.

The reference implementation is [`src/modules/_example/index.ts`](../src/modules/_example/index.ts).
Read it alongside this guide.

## The contract

An integration is a single object implementing `IntegrationProvider`
(`src/lib/modules/types.ts`):

```ts
export interface IntegrationProvider {
  manifest: ModuleManifest;

  validateConfig(input: {
    config: Record<string, unknown>;
    credentials: Record<string, unknown>;
  }): ValidationResult;

  testConnection(ctx: ProviderContext): Promise<HealthReport>;
  checkHealth(ctx: ProviderContext): Promise<HealthReport>;

  collect(ctx: ProviderContext): Promise<CollectedSnapshot>;

  fetchHistory?(ctx: ProviderContext, query: HistoryQuery): Promise<HistorySeries[]>;

  widgets?: WidgetDefinition[];
  navigation?: NavigationEntry[];
  onInstanceRemoved?(instanceId: string): void;
}
```

Only `manifest`, `validateConfig`, `testConnection`, `checkHealth`, and `collect`
are required. `fetchHistory` is optional because some upstreams keep no
time-series data; the metrics engine stores whatever `collect` reports either
way, so charts work for every integration.

### Rules the core relies on

- **`collect` must not throw for partial failures.** If one node is unreachable,
  return the rest and report the problem through health or an event. Throwing
  discards the whole cycle.
- **Never fabricate a value.** If the upstream API does not expose a metric,
  omit the key. Do not substitute `0` or a placeholder — the UI distinguishes
  "reported as zero" from "not reported", and that distinction is the point.
- **`scopeId` must be stable and unique within the instance.** It is the join key
  for history. `qemu:100` is stable; a display name is not.
- **Report vendor-neutral metric names** from `src/lib/metrics/catalog.ts`.
  If you need a new one, add it to the catalog with its unit and display format
  rather than inventing an ad-hoc name.

## The normalized model

Four resource kinds exist. Keeping this list closed is what lets the UI be
written once:

| Kind | Meaning |
| --- | --- |
| `node` | A physical host or hypervisor node |
| `vm` | A virtual machine |
| `container` | A container or lightweight guest |
| `storage` | A storage pool, volume, or share |

Each resource is a `NormalizedResource`:

```ts
{
  kind: "vm",
  scopeId: "qemu:100",          // stable, unique within the instance
  name: "web-frontend",
  parentScopeId: "pve1",         // owning node, or null
  status: "running",             // online | offline | running | stopped | unknown
  metrics: { cpu: 0.13, mem_used: 1113062535, uptime: 265200 },
  units: { mem_used: "B" },
  attributes: { cpu_model: "AMD Ryzen 9 5950X 16-Core Processor" },
  details: { /* vendor detail, stored for the detail view; core never reads this */ },
}
```

`metrics` holds numbers. `attributes` holds the descriptive text the UI shows —
a CPU model, a storage backend — and its names come from
`src/lib/metrics/attributes.ts`, never from the vendor's field names. Anything
the core displays or filters on must be normalized into one of those two, not
left in `details`: the core stores `details` but never reads a key from it.

Metric names and their formatting come from the catalog:

```ts
"cpu"                 // percent-fraction: 0..1, rendered as a percentage
"mem_used"            // bytes
"net_in", "net_out"   // rate-bytes, B/s
"disk_usage_percent"  // percent: already 0..100
"uptime"              // seconds
"response_latency"    // milliseconds
"temperature"         // celsius
```

Declare the format once in the catalog, not in your integration — a `cpu` of
`0.13` is rendered as `13%` everywhere.

If your upstream API cannot supply a catalogued metric at all, name it in
`manifest.unsupportedMetrics`. The metrics explorer then says the source does
not report it, instead of leaving the user to guess whether collection is
merely behind. Do not list a metric that is only temporarily empty.

## Capabilities

`manifest.capabilities` declares what the integration can do. The UI uses this
to decide which navigation entries, pages, and widgets to offer, so an
integration that reports only storage never renders an empty VM table.

```ts
capabilities: ["nodes", "virtual-machines", "containers", "storage",
               "network", "history", "events", "metrics", "read-only"]
```

Declare a capability only when you actually report that data. Declaring
`network` when `collect` never emits `net_in`/`net_out` produces widgets that
render empty.

## Configuration and credentials

Split user input into two groups:

- `configFields` — non-secret settings (host, port, realm, options). Stored in
  the clear and returned to the browser.
- `credentialFields` — secrets. Marked `secret: true`, encrypted at rest with
  AES-256-GCM, and **never** returned to the browser. The API exposes only a
  boolean `credentialsSet` flag.

Both are `FieldDescriptor[]`, which is what lets the settings UI render your
form without knowing anything about your integration.

At runtime, `ProviderContext` gives you `ctx.config` and `ctx.credentials`,
already decrypted. The decrypted credentials exist in memory only for the
duration of the call.

`validateConfig` runs before anything is saved and returns field-keyed errors,
which the form surfaces inline.

## Registering the module

Add your provider to `REGISTERED_MODULES` in
[`src/lib/modules/registry.ts`](../src/lib/modules/registry.ts):

```ts
import { myModule } from "@/modules/my-integration";

const REGISTERED_MODULES: IntegrationProvider[] = [
  proxmoxModule,
  exampleModule,
  myModule,
];
```

This is the only place the core learns your module exists. Nothing else in the
core may import it.

Your module must be enabled and have at least one instance configured before it
collects anything; registration alone does not start polling.

## Contributing UI

### Widgets

A widget is declared as data in the manifest, with a renderer registered on the
client:

```ts
widgets: [
  {
    id: "my-integration.queue-depth",   // conventionally <moduleId>.<widget>
    title: "Queue depth",
    description: "Pending jobs in the processing queue.",
    defaultSize: { w: 4, h: 3 },
    minSize: { w: 3, h: 3 },
    requiresCapabilities: ["metrics"],  // hidden unless the capability is on
  },
]
```

Register the renderer in `src/modules/widget-registry.tsx`, keyed by the same
id. Widgets read normalized data from the public API, so a widget written
against `cpu` works for every integration that reports `cpu`.

### Navigation

Navigation entries are contributed the same way and appear in the sidebar
grouped by `group`:

```ts
navigation: [
  {
    href: "/infrastructure/my-thing",
    label: "My thing",
    icon: "Server",              // Lucide icon name
    group: "infrastructure",     // overview | infrastructure | integrations | system
    requiresCapabilities: ["metrics"],
  },
]
```

## Error handling and health

`checkHealth` runs on a slower cadence than `collect` and reports one of
`healthy`, `degraded`, `unreachable`, `misconfigured`, or `unknown`. Return a
specific `message` — "connection refused to 10.0.0.5:8006" is useful, "error"
is not. The integrations page shows this message to the operator, and the
integration's health feeds the alert engine.

If you cache counters between polls, implement `onInstanceRemoved` so a stale
cache cannot outlive its instance.

## Checklist

- [ ] `manifest` has a stable `id`, accurate `capabilities`, and both field lists
- [ ] `manifest.unsupportedMetrics` names only metrics the upstream cannot supply
- [ ] `validateConfig` rejects bad input with field-keyed messages
- [ ] `testConnection` performs a real request with unsaved credentials
- [ ] `collect` never throws for a partial failure and never fabricates a value
- [ ] Every reported value was measured; nothing is defaulted to `0`
- [ ] `scopeId` values are stable across cycles
- [ ] Metrics use names from `METRIC_NAMES`; attributes use names from
      `ATTRIBUTE_NAMES`; units are declared in the catalog
- [ ] Nothing the core displays is left in vendor-specific `details`
- [ ] The module is registered in `registry.ts` and imported nowhere else
- [ ] `npm run test:e2e` passes; it enforces the naming and honesty rules
- [ ] The integration is read-only unless there is a deliberate reason otherwise
