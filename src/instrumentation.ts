/**
 * Next.js instrumentation hook.
 *
 * Runs once per server process. Used to start the embedded metrics poller so a
 * single-instance deployment needs no separate worker process.
 *
 * Set `ENABLE_EMBEDDED_POLLER=0` and run the standalone poller
 * (`npm run poller`) when deploying multiple instances.
 */
export async function register(): Promise<void> {
  // Only the Node.js runtime has the database driver and timers we need.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { env } = await import("@/lib/env");
  if (!env.metrics.embeddedPollerEnabled) {
    console.info("[instrumentation] Embedded poller disabled.");
    return;
  }

  const { startEmbeddedPoller } = await import("@/lib/metrics/poller");
  startEmbeddedPoller();
}
