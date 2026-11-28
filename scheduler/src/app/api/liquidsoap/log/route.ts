// The playout container's recent requests, for the live log on Stav systému. The web container asks for it with the
// shared SCHEDULER_TOKEN. Deliberately not wrapped in route(): it must not count as a Liquidsoap call, or the
// "Liquidsoap went quiet" check would never fire.
import { HttpError, requireLiquidsoap } from '@/lib/auth';
import { recentLog } from '@/lib/diag';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try { requireLiquidsoap(req); } catch (e) { return Response.json({ error: (e as Error).message }, { status: e instanceof HttpError ? e.status : 500 }); }
  return Response.json(recentLog(Number(new URL(req.url).searchParams.get('since')) || 0));
}
