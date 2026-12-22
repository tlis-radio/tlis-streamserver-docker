// Who listens to the stream on the website, and to what. The site's server reports every listener (POST
// /api/public/listen): play, then a beat about every 15 s while it plays, then stop (or error when the stream did not
// start). What was on air we look up here, in the play log, so the site cannot name a song that did not play.
//   web_listens  one row per listener and item (song, show, broadcast): how long they stayed, whether they switched off
//   web_events   play / stop / error, for counts
// The listener is a one-way code made by the site; no IP and no name comes here. Archive episodes are not here: the
// site keeps those in the CMS (Prehľad, Relácie).
import { and, desc, eq, gte } from 'drizzle-orm';
import { db, schema } from '@/db';
import { onAir } from './now';

export const EVENTS = ['play', 'beat', 'stop', 'error'] as const;
export type WebEvent = typeof EVENTS[number];
export interface Report { session: string; event: WebEvent; anonymous: boolean; site: string; device: 'phone' | 'tablet' | 'computer'; locale: string }

/** Beats further apart than this are two separate stays. */
const GAP = 50_000;
const MIN_BEAT = 5_000;
/** The endpoint is public: at most this many listeners at once, the rest is dropped. */
const MAX_ACTIVE = 2_000;

const active = new Map<string, number>();
function admit(session: string, now: number): boolean {
  if (!active.has(session) && active.size >= MAX_ACTIVE) {
    for (const [k, t] of active) if (now - t > GAP) active.delete(k);
    if (active.size >= MAX_ACTIVE) return false;
  }
  active.set(session, now);
  return true;
}

export function report(stream: string, r: Report, now = Date.now()) {
  if (!admit(r.session, now)) return;
  const d = db(), wl = schema.webListens;
  const prev = d.select().from(wl).where(and(eq(wl.session, r.session), eq(wl.stream, stream))).orderBy(desc(wl.id)).limit(1).get();
  const running = prev && !prev.stopped && now - prev.lastSeen <= GAP ? prev : null;
  if (r.event !== 'beat') {
    // a player that reports the same thing over and over counts once
    const last = d.select().from(schema.webEvents).where(eq(schema.webEvents.session, r.session)).orderBy(desc(schema.webEvents.id)).limit(1).get();
    if (last && last.kind === r.event && now - last.at < MIN_BEAT) return;
    d.insert(schema.webEvents).values({ at: now, session: r.session, stream, site: r.site, kind: r.event }).run();
  }
  if (r.event === 'play' || r.event === 'error') return;
  if (r.event === 'stop' && !running) return;
  if (r.event === 'beat' && running && now - running.lastSeen < MIN_BEAT) return;

  const { now: air, item } = onAir(stream, now);
  if (running?.item === item.key) {
    d.update(wl).set({ lastSeen: now, ms: running.ms + (now - running.lastSeen), stopped: r.event === 'stop' }).where(eq(wl.id, running.id)).run();
    return;
  }
  // the item changed between two beats: up to the change the time belongs to the old one
  let from = now;
  if (running) {
    from = Math.min(now, Math.max(running.lastSeen, air.startedAt ?? now));
    d.update(wl).set({ lastSeen: from, ms: running.ms + (from - running.lastSeen) }).where(eq(wl.id, running.id)).run();
  }
  d.insert(wl).values({
    session: r.session, anonymous: r.anonymous, site: r.site, device: r.device, locale: r.locale, stream,
    item: item.key, state: air.state, title: air.title, artist: air.artist, trackId: item.trackId, segmentId: item.segmentId, segment: air.segment, episodeId: air.episodeId,
    startedAt: from, lastSeen: now, ms: now - from, endsAt: item.endsAt, stopped: r.event === 'stop',
  }).run();
}

/** Everything the "Na webe" part of the Poslucháči screen shows. */
export function webListenStats(days: number, now = Date.now()) {
  const d = db(), wl = schema.webListens, from = now - days * 86_400_000;
  const rows = d.select().from(wl).where(gte(wl.lastSeen, from)).orderBy(wl.id).all();
  const events = d.select().from(schema.webEvents).where(gte(schema.webEvents.at, from)).all();
  const live = rows.filter((x) => !x.stopped && now - x.lastSeen <= GAP);

  // switched off during it = stopped, or went silent, with more than 20 s of it still to come and nothing after it
  const next = new Map<string, number>(), left = new Set<number>();
  for (const x of [...rows].reverse()) {
    const after = next.get(x.session);
    next.set(x.session, x.startedAt);
    if (after != null && after - x.lastSeen <= GAP) continue;
    if (!x.stopped && now - x.lastSeen <= GAP) continue;
    if (x.endsAt != null && x.endsAt - x.lastSeen > 20_000) left.add(x.id);
  }
  type Sum = { title: string; artist: string | null; segment: string | null; state: string; people: Set<string>; heard: number; ms: number; left: number };
  const sum = (key: (x: typeof rows[number]) => string | null, keep: typeof rows) => {
    const m = new Map<string, Sum>();
    for (const x of keep) {
      const k = key(x);
      if (k == null) continue;
      const s = m.get(k) ?? { title: x.title ?? '', artist: x.artist, segment: x.segment, state: x.state, people: new Set<string>(), heard: 0, ms: 0, left: 0 };
      s.people.add(x.session); s.heard++; s.ms += x.ms; if (left.has(x.id)) s.left++;
      m.set(k, s);
    }
    return [...m].map(([k, s]) => ({ key: k, title: s.title, artist: s.artist, segment: s.segment, state: s.state, listeners: s.people.size, heard: s.heard, minutes: Math.round(s.ms / 6_000) / 10, left: s.left }))
      .sort((a, b) => b.minutes - a.minutes);
  };
  const count = (f: (x: typeof rows[number]) => string) => {
    const m = new Map<string, Set<string>>();
    for (const x of rows) m.set(f(x), (m.get(f(x)) ?? new Set()).add(x.session));
    return [...m].map(([name, s]) => ({ name, listeners: s.size })).sort((a, b) => b.listeners - a.listeners);
  };
  return {
    now: new Set(live.map((x) => x.session)).size,
    listeners: new Set(rows.map((x) => x.session)).size,
    hours: Math.round(rows.reduce((a, x) => a + x.ms, 0) / 360_000) / 10,
    plays: events.filter((e) => e.kind === 'play').length,
    errors: events.filter((e) => e.kind === 'error').length,
    items: sum((x) => (x.title == null ? null : x.trackId ? `t${x.trackId}` : `${x.state}:${x.episodeId ?? x.title}`), rows).slice(0, 200),
    segments: sum((x) => x.segment, rows),
    devices: count((x) => x.device), sites: count((x) => x.site), locales: count((x) => x.locale),
  };
}
