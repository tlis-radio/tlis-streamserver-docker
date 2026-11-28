// Live request log for Stav systému: what both curator containers handled in the last minutes (kept in memory only).
// Not wrapped in route(): the screen polls it every two seconds and would otherwise fill the log with itself.
import { HttpError, requireUser } from '@/lib/auth';
import { CONTAINER, recentLog, type LogEntry } from '@/lib/diag';

export const dynamic = 'force-dynamic';
const PLAYOUT_URL = process.env.PLAYOUT_URL ?? 'http://scheduler-playout:3000';

async function playoutLog(since: number): Promise<LogEntry[]> {
  if (CONTAINER !== 'web' || !process.env.SCHEDULER_TOKEN) return [];
  try {
    const r = await fetch(`${PLAYOUT_URL}/api/liquidsoap/log?since=${since}`, {
      headers: { Authorization: `Bearer ${process.env.SCHEDULER_TOKEN}` }, signal: AbortSignal.timeout(1500), cache: 'no-store',
    });
    return r.ok ? await r.json() as LogEntry[] : [];
  } catch { return []; }
}

export async function GET(req: Request) {
  try { await requireUser(req); } catch (e) { return Response.json({ error: (e as Error).message }, { status: e instanceof HttpError ? e.status : 500 }); }
  const since = Number(new URL(req.url).searchParams.get('since')) || 0;
  const all = [...recentLog(since), ...await playoutLog(since)].sort((a, b) => a.at - b.at);
  return Response.json({ now: Date.now(), entries: all });
}
