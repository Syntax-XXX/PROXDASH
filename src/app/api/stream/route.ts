import { sessionToken, userForToken } from "@/lib/auth/session";
import { subscribe, getLastTick, openStreams, type LiveEvent } from "@/lib/metrics/live";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server-Sent Events stream.
 *
 * Pushes a tick to the browser after each collection cycle so widgets can
 * refresh without polling. The stream sends a keep-alive comment every 25
 * seconds to survive idle timeouts in reverse proxies, and closes once the
 * session behind it has ended.
 *
 * SSE is used rather than WebSockets because the traffic is one-directional
 * and SSE reconnects automatically in the browser.
 */
export async function GET(request: Request) {
  const token = await sessionToken();
  if (!token || !(await userForToken(token))) {
    return new Response("Unauthorized", { status: 401 });
  }

  const encoder = new TextEncoder();
  let stop = () => undefined as void;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const write = (text: string) => {
        if (closed) return;
        // A client that stopped reading must not make the buffer grow forever.
        if ((controller.desiredSize ?? 0) < -100) return stop();
        controller.enqueue(encoder.encode(text));
      };
      const send = (data: unknown, event: string) =>
        write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

      const unsubscribe = subscribe((event: LiveEvent) => send(event, event.type));
      // Keep-alive comments prevent intermediary proxies from closing an idle
      // connection.
      const keepAlive = setInterval(() => {
        write(": keep-alive\n\n");
        userForToken(token).then(
          (user) => {
            if (!user) stop();
          },
          () => undefined, // The database is briefly away; check again next time.
        );
      }, 25_000);

      stop = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        openStreams.delete(stop);
        clearInterval(keepAlive);
        request.signal.removeEventListener("abort", stop);
        try {
          controller.close();
        } catch {
          // Already closed by the client.
        }
      };
      openStreams.add(stop);
      request.signal.addEventListener("abort", stop);

      send({ type: "connected", lastTick: getLastTick() }, "ready");
    },
    cancel() {
      stop();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
