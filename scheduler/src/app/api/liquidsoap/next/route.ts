// Liquidsoap's request.dynamic asks here for the next item. 204 = nothing, it falls back to its folders.
// The body is a liquidsoap request URI with annotations, ready for request.create().
import { route, requireLiquidsoap } from '@/lib/auth';
import { nextItem } from '@/lib/picker';
import { streamOf } from '@/lib/streams';

export const dynamic = 'force-dynamic';

const q = (s: string) => JSON.stringify(s); // liquidsoap annotate values are double-quoted strings

export const GET = route(async (req) => {
  requireLiquidsoap(req);
  const n = nextItem(streamOf(new URL(req.url).searchParams.get('stream')));
  if (!n) return new Response(null, { status: 204 });
  const meta = [
    `tlis_log_id=${q(String(n.logId))}`, `tlis_kind=${q(n.kind)}`, `tlis_segment=${q(n.segment)}`,
    `title=${q(n.title)}`, ...(n.artist ? [`artist=${q(n.artist)}`] : []),
  ].join(',');
  return Response.json({ uri: `annotate:${meta}:${n.file}`, ...n });
});
