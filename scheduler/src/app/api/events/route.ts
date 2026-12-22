// Live sync: a long response that sends one line per change ({"topics": [...]}), see lib/changes.ts and ui/live.ts.
// Read with fetch, not EventSource, because the login travels in the Authorization header.
import { route, requireUser } from '@/lib/auth';
import { onChange } from '@/lib/changes';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  const client = new URL(req.url).searchParams.get('client');
  const enc = new TextEncoder();
  let stop = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      const send = (s: string) => { try { c.enqueue(enc.encode(s)); } catch { stop(); } };
      const off = onChange((x) => { if (!x.client || x.client !== client) send(`${JSON.stringify({ topics: x.topics })}\n`); });
      const ping = setInterval(() => send('\n'), 20_000); // keeps proxies from closing a quiet connection
      stop = () => { off(); clearInterval(ping); };
      req.signal.addEventListener('abort', () => { stop(); try { c.close(); } catch { /* already closed */ } });
      send('\n');
    },
    cancel() { stop(); },
  });
  // no-transform: otherwise Next gzips it and holds the lines back
  return new Response(body, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
});
