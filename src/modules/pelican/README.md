# Pelican Panel (not implemented)

This directory is a placeholder for a future Pelican Panel integration. Nothing
here is implemented or registered — the core has no reference to it.

It exists to record the design so the work is mechanical when it starts, and to
prove the modularity claim: adding Pelican should require **no core changes**.

## Planned shape

Pelican Panel is a game-server control panel (a Pterodactyl fork) that keeps two
separate APIs:

- **Application API** (`papp_` key, admin): manages configuration — nodes, eggs,
  users, server build limits. Base path `/api/application`.
- **Client API** (`pacc_` key, server owner): what a user does day to day, and
  where live resource usage lives. Base path `/api/client`.

This split matters for a monitoring integration and is the main design question,
not an implementation detail. The mapping onto the closed resource set:

| Pelican concept | Resource kind | Notes |
| --- | --- | --- |
| Node (wings daemon host) | `node` | From `GET /api/application/nodes` |
| Server | `container` | From `GET /api/application/servers` |
| — | `storage` | Only if the API exposes allocation capacity |

`virtual-machines` is intentionally absent: Pelican runs containers, not VMs.
Declaring the capability would produce empty VM views.

## The honest data problem

The Application API lists nodes and servers, but a node's *allocated* memory and
CPU are limits, not usage. It does not report live consumption.

Live per-server usage comes from the Client API
(`GET /api/client/servers/{id}/resources`), which is scoped to a single server
and needs a client key. One application key cannot read usage for every server.

Pelican also keeps **no historical statistics** — the panel's charts begin
drawing when the page is opened. There is no upstream equivalent of Proxmox's
RRD data.

Two consequences, to be decided when this integration is built:

1. **How usage is obtained.** Either accept a client key per server, or report
   only what the Application API genuinely exposes (inventory, status, limits)
   and clearly label usage as unavailable. Fabricating usage from limits would
   violate the honesty rule in `AGENTS.md`.
2. **`fetchHistory` stays unimplemented.** With no upstream history, the
   integration should rely on the platform's own metric store, which records
   whatever `collect` reports. Historical charts then work without the
   integration supplying history. This is exactly why `fetchHistory` is
   optional in the provider contract.

## Planned manifest

```ts
const manifest: ModuleManifest = {
  id: "pelican",
  name: "Pelican Panel",
  version: "0.1.0",
  description: "Monitor Pelican Panel nodes and game servers.",
  icon: "Gamepad2",
  category: "panel",
  // "history" is intentionally omitted until usage collection is settled:
  // Pelican keeps no upstream history, and claiming the capability would
  // advertise charts the integration cannot back with data.
  capabilities: ["nodes", "containers", "events", "metrics", "read-only"],
  configFields: [
    { name: "baseUrl", label: "Panel URL", type: "url", required: true },
  ],
  credentialFields: [
    { name: "apiKey", label: "Application API key", type: "password", secret: true },
  ],
  defaultPollIntervalSeconds: 60,
};
```

## Planned mapping

- `GET /api/application/nodes` → one `node` resource per daemon host.
- `GET /api/application/servers` → one `container` resource per game server,
  with `parentScopeId` set to its node.
- Live usage, if implemented, comes from the Client API resources endpoint.
  Anything the API does not expose is omitted, never zero-filled — see the
  honesty rule in `AGENTS.md`.
- `fetchHistory` is left unimplemented; the platform's own metric store supplies
  history from each `collect`.

## What to do

1. Implement `IntegrationProvider` in `src/modules/pelican/index.ts`.
2. Add it to `REGISTERED_MODULES` in `src/lib/modules/registry.ts`.
3. Optionally declare widgets and register renderers in
   `src/modules/widget-registry.tsx`.

See [docs/INTEGRATION_GUIDE.md](../../docs/INTEGRATION_GUIDE.md) and the working
reference in `src/modules/_example/index.ts`.
