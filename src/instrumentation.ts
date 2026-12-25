/**
 * Next.js instrumentation hook.
 *
 * Runs once per server process. Used to start the embedded metrics poller so a
 * single-instance deployment needs no separate worker process.
 *
 * When deploying multiple instances, set `ENABLE_EMBEDDED_POLLER=1` on exactly
 * one of them; there is no standalone poller.
 */
export async function register(): Promise<void> {
  // Only the Node.js runtime has the database driver and timers we need.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { env, checkEnvironment } = await import("@/lib/env");
  try {
    checkEnvironment();
  } catch (err) {
    // Next.js would log the error and keep a server running that cannot answer.
    console.error(`[env] ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }
  const { installPeerTracking } = await import("@/lib/net/peer");
  installPeerTracking();
  const { installShutdownHandler } = await import("@/lib/shutdown");
  installShutdownHandler();

  if (!env.metrics.embeddedPollerEnabled) {
    console.info("[instrumentation] Embedded poller disabled.");
    return;
  }

  const { startEmbeddedPoller } = await import("@/lib/metrics/poller");
  startEmbeddedPoller();
}
