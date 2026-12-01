// Návštevnosť webu: everything Umami knows about tlis.sk for one period (lib/webStats.ts), kept five minutes.
// GET ?range=24h | 7d | 30d | 90d
import { HttpError, requireUser, route } from '@/lib/auth';
import { RANGES, webStats, type Range } from '@/lib/webStats';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  const range = new URL(req.url).searchParams.get('range') ?? '30d';
  if (!(RANGES as readonly string[]).includes(range)) throw new HttpError(400, `range: ${RANGES.join(' | ')}`);
  return Response.json(await webStats(range as Range));
});
