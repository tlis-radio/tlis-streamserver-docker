// Liquidsoap reports when a scheduler item actually went on air (on_track), so timing estimates stay right.
import { route, requireLiquidsoap, HttpError } from '@/lib/auth';
import { markStarted } from '@/lib/picker';

export const dynamic = 'force-dynamic';

export const POST = route(async (req) => {
  requireLiquidsoap(req);
  const id = Number(new URL(req.url).searchParams.get('log_id'));
  if (!id) throw new HttpError(400, 'log_id');
  markStarted(id);
  return new Response(null, { status: 204 });
});
