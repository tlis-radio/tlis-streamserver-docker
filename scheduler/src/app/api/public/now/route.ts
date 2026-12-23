// Public, no login: what is on air right now (?stream=, default the main one). The website's "now playing" reads this.
import { route } from '@/lib/auth';
import { onAir, playedSongs } from '@/lib/now';
import { streamOf } from '@/lib/streams';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  const stream = streamOf(new URL(req.url).searchParams.get('stream'));
  return Response.json({ stream, ...onAir(stream, Date.now(), true).now, history: playedSongs(stream) }, { headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
});
