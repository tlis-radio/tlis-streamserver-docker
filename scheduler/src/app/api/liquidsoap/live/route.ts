// Liquidsoap reports every few seconds whether the studio / outside-broadcast inputs are connected (?studio=true&extra=false).
import { route, requireLiquidsoap } from '@/lib/auth';
import { reportLive } from '@/lib/live';

export const dynamic = 'force-dynamic';

export const POST = route(async (req) => {
  requireLiquidsoap(req);
  const p = new URL(req.url).searchParams;
  reportLive({ studio: p.get('studio') === 'true', extra: p.get('extra') === 'true' });
  return new Response(null, { status: 204 });
});
