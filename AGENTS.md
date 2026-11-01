<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Repository notes

## What this is

Modular infrastructure monitoring dashboard. Core + integrations + UI system.
Proxmox VE is the first (and currently only) real integration. Pelican Panel is
planned but **not implemented** — do not add it.

## Architecture invariants

These are load-bearing. Breaking one breaks the modularity claim.

- `src/lib/modules/registry.ts` is the **only** place the core imports a module.
  Never import `src/modules/<id>` from anywhere else in the core.
- Integrations report metric names from `src/lib/metrics/catalog.ts`. The core
  must never learn a vendor-specific name (`cpu` is correct; `pve_cpu` is not).
- Formatting (percent-fraction, bytes, rate, celsius) is declared once in the
  metric catalog, never in an integration or widget.
- `RESOURCE_KINDS` is a closed set: `node`, `vm`, `container`, `storage`.
- The core must work with zero integrations installed.

## Honesty rule (important)

Never fabricate a monitoring value. If the upstream API does not expose a
metric, omit the key — do not emit `0` or a placeholder. The UI distinguishes
"reported as zero" from "not reported".

An integration also declares metrics it can *never* supply, because the upstream
API has no such reading, in `manifest.unsupportedMetrics`. The metrics explorer
uses that to explain an empty chart as a source limitation rather than a
collection gap. Proxmox exposes no temperature through its REST API, so the
Proxmox module declares `unsupportedMetrics: ["temperature"]`. Only declare a
metric here when it is structurally unavailable; a metric that merely has no
samples yet must not be listed.

Vendor-specific `details` are stored but never read by the core. Anything the
core needs to display or filter on must be normalized first — as a metric name
from `src/lib/metrics/catalog.ts` or an attribute name from
`src/lib/metrics/attributes.ts`. This rule is enforced by assertions in
`scripts/e2e-check.ts`.

## Commands

```bash
npm run typecheck        # tsc --noEmit
npm run lint
npm run build
npm run mock:proxmox     # persistent mock Proxmox on https://127.0.0.1:8006
npm run test:e2e         # self-contained pipeline harness (needs MOCK_PROXMOX_PORT if mock is running)
```

`npm run test:e2e` needs a live PostgreSQL (same `DATABASE_URL` as the app). It
uses real code paths and a real database; the only stand-in is the upstream
Proxmox HTTP surface.

## Gotchas

- **Proxmox serializes booleans as integers** (`online: 1`, `active: 1`,
  `quorate: 1`). Compare with a truthiness/number check, never `=== true`.
  This bug made every node appear offline.
- **`server-only` under tsx.** Next aliases the `server-only` marker to an empty
  module at build time; plain Node does not. Scripts that import server modules
  need `scripts/server-only-hook.mjs` via `--import`.
- **Server components cannot read values out of a `"use client"` module.** A
  server component importing an array from a client module sees a client
  reference, not the value. This caused a dashboard footer to render `0`
  widgets. Pass data down as props, or compute it inside the client component.
- **Widgets gated on a capability stay hidden until some enabled module
  declares it.** If a default-layout widget shows "not available in this
  build", check `manifest.capabilities` before assuming the renderer is missing.
- Two `next-server` processes will bind port 3000; a stale one silently serves
  old HTML. Kill all of them when restarting after a build.
- **One `EventSource` per dashboard, not per widget.** Browsers allow about six
  concurrent connections per origin over HTTP/1.1, and an `EventSource` never
  releases its socket. One stream per live widget starved the plain `/api/*`
  fetches queued behind them, leaving widgets stuck on their loading skeleton.
  `src/lib/hooks/use-api.ts` keeps a single reference-counted stream; a widget
  must go through `useLiveRefresh` rather than construct its own `EventSource`.

## Conventions

- TypeScript strict mode. No `any` without justification.
- Tailwind design tokens (`bg-surface`, `text-muted`, `border-border`), not raw
  palette colours. Dark theme is the default; light theme is a token swap.
- Reusable primitives live in `src/components/ui`; charts in
  `src/components/charts`.
- All external requests happen server-side. Credentials never reach the client.
