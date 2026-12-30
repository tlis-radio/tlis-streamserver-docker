// Public, no login: what is planned (?from=&to= in ms, default the next 7 days, at most 42; ?stream=, default the main
// one). The website's Harmonogram reads this. Only the top of the calendar: `blocks` are what wins at each moment, with
// nothing about what lies below it or how the songs are split; `live` are the planned studio broadcasts.
// A playlist goes by the name of its rule ("Večer 18-24"): segment names are for the people in the curator.
import { db, schema } from '@/db';
import { route } from '@/lib/auth';
import { calendarRules, defaultPlays, occurrences, type Occurrence } from '@/lib/schedule';
import { pieces } from '@/lib/share';
import { streamOf } from '@/lib/streams';

export const dynamic = 'force-dynamic';

const DAY = 86_400_000;

export const GET = route(async (req) => {
  const q = new URL(req.url).searchParams;
  const stream = streamOf(q.get('stream'));
  const from = Number(q.get('from')) || Date.now();
  const to = Math.min(Number(q.get('to')) || from + 7 * DAY, from + 42 * DAY);
  const { id, name, kind, episodeId } = schema.segments;
  const segs = new Map(db().select({ id, name, kind, episodeId }).from(schema.segments).all().map((s) => [s.id, s]));
  const show = (o: Occurrence, start = o.start, end = o.end) => {
    const s = segs.get(o.segmentId);
    return { name: s?.kind === 'playlist' ? o.ruleName : s?.name ?? o.ruleName, kind: s?.kind ?? 'playlist', episodeId: s?.episodeId ?? null, start, end };
  };

  const all = occurrences(calendarRules(stream), from, to);
  const isLive = (o: Occurrence) => segs.get(o.segmentId)?.kind === 'live';
  const top: { o: Occurrence; start: number; end: number }[] = [];
  for (const p of pieces(all.filter((o) => !isLive(o)), from, to, defaultPlays(stream))) {
    const o = p.parts[0].o; // highest priority first
    const last = top[top.length - 1];
    if (!o) continue;
    if (last?.o.key === o.key && last.end === p.start) last.end = p.end;
    else top.push({ o, start: p.start, end: p.end });
  }
  return Response.json(
    { stream, from, to, blocks: top.map((t) => show(t.o, t.start, t.end)), live: all.filter(isLive).map((o) => show(o)) },
    { headers: { 'Cache-Control': 'public, max-age=30', 'Access-Control-Allow-Origin': '*' } },
  );
});
