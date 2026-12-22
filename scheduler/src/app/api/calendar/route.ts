// Occurrences in [from, to) plus the pieces of them that are actually on air: highest priority first, each with its
// share (`pct`) and where it starts across the width (`off`).
// The Default isn't listed: it is whatever is left uncovered.
import { route, requireUser } from '@/lib/auth';
import { occurrences, calendarRules, defaultPlays, segmentKinds } from '@/lib/schedule';
import { pieces } from '@/lib/share';
import { liveSessions } from '@/lib/live';
import { streamOf } from '@/lib/streams';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  const url = new URL(req.url);
  const from = Number(url.searchParams.get('from')) || Date.now();
  const to = Math.min(Number(url.searchParams.get('to')) || from + 7 * 86_400_000, from + 42 * 86_400_000);
  const kinds = segmentKinds();
  const stream = streamOf(url.searchParams.get('stream'));
  const all = occurrences(calendarRules(stream), from, to).map((o) => ({ ...o, kind: kinds.get(o.segmentId) ?? 'playlist' }));
  const list = all.filter((o) => o.kind !== 'live'); // Live markers put nothing on air
  const onAir: { key: string; start: number; end: number; pct: number; off: number }[] = [];
  for (const p of pieces(list, from, to, defaultPlays(stream))) {
    let off = 0;
    for (const { o, pct } of p.parts) {
      const same = o && onAir.find((x) => x.key === o.key && x.end === p.start && x.pct === pct && x.off === off);
      if (same) same.end = p.end;
      else if (o) onAir.push({ key: o.key, start: p.start, end: p.end, pct, off });
      off += pct;
    }
  }
  return Response.json({ occurrences: all, onAir, sessions: liveSessions(from, to) });
});
