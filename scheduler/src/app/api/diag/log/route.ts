// Live request log for Stav systému: what both curator containers handled in the last minutes (kept in memory only).
// Not wrapped in route(): the screen polls it every two seconds and would otherwise fill the log with itself.
import { HttpError, requireUser } from '@/lib/auth';
import { requestLog } from '@/lib/infraFeed';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try { await requireUser(req); } catch (e) { return Response.json({ error: (e as Error).message }, { status: e instanceof HttpError ? e.status : 500 }); }
  return Response.json({ now: Date.now(), entries: await requestLog(Number(new URL(req.url).searchParams.get('since')) || 0) });
}
