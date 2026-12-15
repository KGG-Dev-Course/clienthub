import { auth } from "@/auth";
import { bffStreamUrl, userToken } from "@/lib/bff";

export const dynamic = "force-dynamic";

/**
 * Relays the BFF's status stream to the browser as Server-Sent Events. The session decides what the
 * user may see; the BFF filters by tenant again. Closing the tab aborts the upstream request.
 */
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return new Response("Unauthorized", { status: 401 });

  const upstream = await fetch(bffStreamUrl(), {
    headers: { authorization: `Bearer ${await userToken(session.user)}`, accept: "text/event-stream" },
    signal: req.signal,
    cache: "no-store",
  }).catch(() => null);
  if (!upstream?.ok || !upstream.body) return new Response("Stream unavailable", { status: 502 });

  return new Response(upstream.body, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" },
  });
}
