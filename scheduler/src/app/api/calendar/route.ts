// Occurrences in [from, to) plus the pieces of them that are actually on air (highest priority wins).
// The Default isn't listed: it is whatever is left uncovered.
import { route, requireUser } from '@/lib/auth';
import { occurrences, liveRules, winner } from '@/lib/schedule';
import { streamOf } from '@/lib/streams';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  const url = new URL(req.url);
  const from = Number(url.searchParams.get('from')) || Date.now();
  const to = Math.min(Number(url.searchParams.get('to')) || from + 7 * 86_400_000, from + 42 * 86_400_000);
  const list = occurrences(liveRules(streamOf(url.searchParams.get('stream')), from), from, to);
  const cuts = [...new Set(list.flatMap((o) => [o.start, o.end]).concat(from, to))].filter((x) => x >= from && x <= to).sort((a, b) => a - b);
  const onAir: { key: string; start: number; end: number }[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const [a, b] = [cuts[i], cuts[i + 1]];
    const w = winner(list.filter((o) => o.start <= a && a < o.end));
    if (!w) continue;
    const prev = onAir[onAir.length - 1];
    if (prev && prev.key === w.key && prev.end === a) prev.end = b;
    else onAir.push({ key: w.key, start: a, end: b });
  }
  return Response.json({ occurrences: list, onAir });
});
