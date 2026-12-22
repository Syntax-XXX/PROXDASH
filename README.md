# Infrastructure Dashboard

A modular infrastructure monitoring platform. The core ships as a working
dashboard with authentication, dashboards, metrics, alerts, and a provider
registry. External services are monitored through independent integrations.

**Proxmox VE is the first integration and is fully functional.** The core has no
knowledge of Proxmox or any other vendor: it only speaks the normalized metric
vocabulary in `src/lib/metrics/catalog.ts`.

## Architecture

Three layers, each replaceable without touching the others:

| Layer | Location | Responsibility |
| --- | --- | --- |
| Core | `src/lib`, `src/app`, `src/components` | Auth, dashboards, navigation, metrics engine, alert engine, module registry, database |
| Integrations | `src/modules/<id>` | Connect, authenticate, fetch, normalize, report health, contribute widgets and navigation |
| UI system | `src/components/ui`, `src/components/charts` | Reusable cards, tables, badges, charts, stat tiles |

The core works with **zero integrations installed**. Adding an integration
requires no core changes — see [docs/INTEGRATION_GUIDE.md](docs/INTEGRATION_GUIDE.md).

### The module registry is the only coupling point

`src/lib/modules/registry.ts` imports each module and registers it. Nothing else
in the core imports a module. A module declares its abilities through
`capabilities`, and the UI derives navigation entries, pages, and available
widgets from those capabilities — a module that reports only storage never
renders empty VM tables.

### Normalized metrics

Integrations report vendor-neutral metric names (`cpu`, `mem_used`, `net_in`,
`disk_usage_percent`, …). Units and display formatting are declared once in the
catalog, not per integration. Alert rules, charts, and widgets are written
against those names, so they work with every integration that reports them.

## Honest data

The platform never invents a reading:

- A metric the upstream API does not expose is **absent**, not zero. The UI
  renders an explicit "not reported" state instead of a placeholder number.
- Proxmox exposes no temperature reading through its REST API, so the Proxmox
  module declares `unsupportedMetrics: ["temperature"]`. The metrics explorer
  then explains the empty chart as a source limitation rather than a collection
  gap. The `temperature` metric stays in the catalog for integrations that can
  supply it (for example an SSH or IPMI module).
- A stopped VM reports the API's real zero values, and offline nodes report no
  metrics at all rather than a stale last-known figure.

## Technology

- **Next.js 16** (App Router) with React 19 and TypeScript in strict mode
- **PostgreSQL** via `pg`, schema and migrations managed with **Drizzle Kit**
- **Tailwind CSS** design tokens with a dark-first theme and a light theme
- **Recharts** for charts, **dnd-kit** for dashboard layout editing, **cmdk**
  for the command palette
- **Zod** for request validation

## Requirements

- Node.js 20+
- PostgreSQL 14+

## Installation

```bash
npm install
cp .env.example .env
```

Fill in `.env`:

```bash
# Generate the encryption key.
openssl rand -hex 32   # APP_ENCRYPTION_KEY
```

`DATABASE_URL` must point at a database the app can create tables in. Apply the
schema:

```bash
npx drizzle-kit migrate
```

Then start the app:

```bash
npm run dev      # development
npm run build && npm run start   # production
```

On first start, if no users exist, the bootstrap admin from
`BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` is created. Change that
password after the first sign-in.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `APP_ENCRYPTION_KEY` | 32-byte hex key; encrypts integration credentials at rest (AES-256-GCM) |
| `APP_URL` | Public origin, accepted by the cross-origin check on mutating requests |
| `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` | First-run admin account |
| `METRICS_POLL_INTERVAL_SECONDS` | Default polling cadence (default 30); the settings page overrides it |
| `METRICS_RETENTION_DAYS` | How long history is kept (default 30); the settings page overrides it |
| `ENABLE_EMBEDDED_POLLER` | `1` runs the poller inside the web process (single-instance deployments) |

Rotating `APP_ENCRYPTION_KEY` makes already-stored credentials undecryptable;
re-enter them afterwards.

## Connecting Proxmox VE

Create an API token in the Proxmox UI (**Datacenter → Permissions → API Tokens**)
with the `PVEAuditor` role. `PVEAuditor` is read-only, which matches the
integration's read-only scope. Then in the dashboard go to **Add Integration →
Proxmox VE** and enter:

- the hostname or IP of a cluster node,
- the API port (default `8006`),
- the token ID (`user@realm!tokenname`),
- the token secret.

Use **Test connection** before saving. The secret is encrypted with
`APP_ENCRYPTION_KEY` and is never sent to the browser — the API only ever
returns boolean `credentialsSet` flags.

For self-signed certificates in a homelab, either import the CA (for example
through `NODE_EXTRA_CA_CERTS`) or turn off TLS verification for that one
connection in its form. TLS verification is on by default.

## Security

- Credentials are encrypted at rest with AES-256-GCM and decrypted in memory
  only for the duration of an upstream request.
- All upstream requests are made server-side. The browser never receives a
  credential, and there is no browser-to-Proxmox path.
- Sessions use random opaque tokens in `httpOnly` cookies; only a hash is stored.
  In production the cookie is `Secure`, so serve the dashboard over HTTPS.
  Passwords are stored as scrypt
  hashes.
- Role-based access control with `admin`, `operator`, and `viewer` roles.
- Every mutating action is written to the audit log.
- Request bodies are validated with Zod before use.
- The Proxmox integration is read-only and never issues a state-changing call.

## Development

```bash
npm run typecheck    # tsc --noEmit
npm run lint
npm run build
```

### Testing against a real API surface

The application code contains no mocks. To exercise the full pipeline — HTTP
client, normalization, metric store, and alert engine — against a real database,
run the harness. It starts a local server implementing the subset of the
Proxmox VE REST API this integration reads, following the official API viewer
schema, then runs one real collection cycle:

```bash
npm run mock:proxmox     # persistent mock on https://127.0.0.1:8006
npm run test:e2e         # self-contained harness (uses port 8006, or set MOCK_PROXMOX_PORT)
```

Both create a throwaway TLS certificate with the `openssl` command line tool. Set
`MOCK_PROXMOX_CERT_DIR` to use your own `key.pem` and `cert.pem` instead.

The harness asserts, among other things, that a node reports no fabricated
temperature and that an unreachable host is reported as unreachable rather than
silently producing empty data.

## Project layout

```
src/
  app/                     routes and API handlers
  components/
    charts/                reusable chart components
    dashboard/             dashboard grid, widget catalog, widget host
    layout/                sidebar, top bar, command palette
    ui/                    design-system primitives
  lib/
    alerts/                alert engine (vendor-neutral)
    auth/                  sessions, password hashing, roles
    crypto/                credential encryption
    dashboards/            dashboard layout persistence
    db/                    pool, schema, migrations
    metrics/               metric catalog, ranges, store, poller
    modules/               registry, provider contract, integration instances
  modules/
    proxmox/               the Proxmox VE integration
    _example/              reference implementation of the provider interface
```

## Roadmap

The provider interface is stable and documented. Pelican Panel, Docker, SSH,
Synology, TrueNAS, and network-device integrations can be added as independent
modules without modifying the core.
