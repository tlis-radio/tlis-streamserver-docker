// Liquidsoap asks every 2 s whether it should cut the playing song: { skip: true } when a punctual single is due.
import { route, requireLiquidsoap } from '@/lib/auth';
import { cueSkip } from '@/lib/picker';
import { streamOf } from '@/lib/streams';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  requireLiquidsoap(req);
  return Response.json({ skip: cueSkip(streamOf(new URL(req.url).searchParams.get('stream'))) });
});
