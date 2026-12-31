// Who heard a show live on tlis.sk, and when. Worked out from ListeningSessionsStream: one row per listener and
// episode, segments[i] = heartbeats in the i-th 15 s of the broadcast. The row was created at the first filled slot, so
// every other slot can be placed in time from it. Music between shows has no episode and is not here.
// (This used to come from stream_listeners, written by the icecast-listeners watcher, which no longer runs.)
import type { Episode } from './types';

export interface LiveRow { episode_id: string; session_id: string; segments?: number[] | null; date_created: string }
export interface Sample { at: number; count: number }

const SLOT = 15_000;
const MINUTE = 60_000;
/** Minutes further apart than this are two broadcasts. */
const BROADCAST_GAP = 45 * MINUTE;

/** The minutes (ms) in which this listener was hearing the show. */
function minutesOf(row: LiveRow): number[] {
  const seg = Array.isArray(row.segments) ? row.segments : [];
  const first = seg.findIndex((n) => !!n);
  if (first < 0) return [];
  const created = new Date(row.date_created).getTime();
  const out = new Set<number>();
  seg.forEach((n, i) => { if (n) out.add(Math.floor((created + (i - first) * SLOT) / MINUTE) * MINUTE); });
  return [...out];
}

type Minutes = Map<number, Set<string>>;
const add = (m: Minutes, at: number, who: string) => { const s = m.get(at); if (s) s.add(who); else m.set(at, new Set([who])); };
const peakOf = (m: Minutes) => [...m.values()].reduce((a, s) => Math.max(a, s.size), 0);

export function liveStats(rows: LiveRow[], episodes: Episode[], slugs: Map<string, string> = new Map()) {
  const all: Minutes = new Map();
  const byEpisode = new Map<string, { people: Set<string>; minutes: Minutes }>();
  for (const r of rows) {
    const minutes = minutesOf(r);
    if (!minutes.length) continue;
    const id = String(r.episode_id);
    let e = byEpisode.get(id);
    if (!e) byEpisode.set(id, e = { people: new Set(), minutes: new Map() });
    e.people.add(r.session_id);
    for (const at of minutes) { add(all, at, r.session_id); add(e.minutes, at, r.session_id); }
  }
  const samples: Sample[] = [...all].map(([at, s]) => ({ at, count: s.size })).sort((a, b) => a.at - b.at);
  const episodeOf = new Map(episodes.map((e) => [String(e.id), e]));
  const slugOf = (e: Episode | null) => (e ? slugs.get(String(e.id)) ?? null : null);

  const top = samples.reduce<Sample | null>((best, s) => (!best || s.count > best.count ? s : best), null);
  const allTimePeak = top && { count: top.count, date: new Date(top.at).toISOString() };

  let lastStream = null;
  if (samples.length) {
    let from = samples.length - 1;
    while (from > 0 && samples[from].at - samples[from - 1].at <= BROADCAST_GAP) from--;
    const run = samples.slice(from);
    const start = run[0].at, end = run[run.length - 1].at + MINUTE;
    const people = new Set<string>();
    run.forEach((s) => all.get(s.at)!.forEach((who) => people.add(who)));
    // the episode most of them had on
    let episode: Episode | null = null, most = 0;
    for (const [id, e] of byEpisode) {
      const heard = new Set<string>();
      e.minutes.forEach((s, at) => { if (at >= start && at < end) s.forEach((who) => heard.add(who)); });
      if (heard.size > most) { most = heard.size; episode = episodeOf.get(id) ?? null; }
    }
    lastStream = {
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      peakListeners: Math.max(...run.map((s) => s.count)),
      avgListeners: run.reduce((a, s) => a + s.count, 0) / run.length,
      uniqueListeners: people.size,
      episode,
      showSlug: slugOf(episode),
    };
  }

  const topEpisodes = [...byEpisode]
    .flatMap(([id, e]) => {
      const episode = episodeOf.get(id);
      return episode ? [{ episode, uniqueListeners: e.people.size, peakListeners: peakOf(e.minutes), showSlug: slugOf(episode) }] : [];
    })
    .sort((a, b) => b.uniqueListeners - a.uniqueListeners || b.peakListeners - a.peakListeners)
    .slice(0, 5);

  return { samples, lastStream, topEpisodes, allTimePeak };
}

/** One point per step (the most at once within it), with zeros where nobody listened so the line drops between shows. */
export function liveSeries(samples: Sample[], step: number, since: number, offset = 0): { at: number; listeners: number }[] {
  const buckets = new Map<number, number>();
  for (const s of samples) {
    if (s.at < since) continue;
    const k = Math.floor((s.at - offset) / step) * step + offset;
    buckets.set(k, Math.max(buckets.get(k) ?? 0, s.count));
  }
  const out: { at: number; listeners: number }[] = [];
  let prev: number | null = null;
  for (const [at, listeners] of [...buckets].sort((a, b) => a[0] - b[0])) {
    if (prev === null) out.push({ at: at - step, listeners: 0 });
    else if (at - prev > step) {
      out.push({ at: prev + step, listeners: 0 });
      if (at - prev > 2 * step) out.push({ at: at - step, listeners: 0 });
    }
    out.push({ at, listeners });
    prev = at;
  }
  if (prev !== null) out.push({ at: prev + step, listeners: 0 });
  return out;
}
