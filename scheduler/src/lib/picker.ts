// What liquidsoap should play next. Liquidsoap asks (GET /api/liquidsoap/next) one item ahead of time, so we first
// estimate when that item will start (end of the previous item we handed out), then look at the calendar for that time.
//
// Order of decisions:
//   1. the previous segment just stopped being on air (ended, or a higher priority one took over)
//      → its end jingle ("Počúval si Chill hudbu"), once
//   2. no rule on air → the Default segment (24/7, below every rule); Default empty → 204 and liquidsoap
//      uses its old time-of-day folders as the last resort
//   3. new occurrence → its start jingle ("A teraz Hard hudba"), once
//   4. N songs since the last jingle → one of the segment's jingles
//   5. otherwise a song
// A single (one file dropped on the calendar) is simpler: it is handed out once, with no jingles, and once it has
// been handed out its block counts as finished, so whatever lies under it plays again. If it is marked punctual,
// liquidsoap is told to cut the playing song at its start time (cueSkip), instead of waiting for the song to end.
// The song currently playing is always finished; a segment can overrun its end by up to one song.
//
// Shuffle: never-played tracks first; otherwise a random pick among the least recently played half. Picking strictly
// the oldest would freeze the first shuffle into a fixed order, the bucket keeps it random.
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import path from 'node:path';
import { db, schema, LIBRARY_DIR } from '@/db';
import { currentLive } from './live';
import { liveRules, occurrences, winner, type Occurrence } from './schedule';

type Track = typeof schema.tracks.$inferSelect;
type Slot = { key: string; ruleId: number | null; segmentId: number; stream: string };
type Kind = (typeof schema.playLog.$inferSelect)['kind'];

/** An end jingle only follows if our previous item ended at most this long before (not one from last week). */
const END_JINGLE_GRACE = 10 * 60_000;

export interface NextItem {
  logId: number; kind: Kind; trackId: number; title: string; artist: string | null;
  file: string; // absolute path, same inside liquidsoap
  segment: string; expectedStart: number;
}

export function bucketPick<T extends { id: number; lastPlayedAt: number | null }>(list: T[], avoidId?: number | null): T | null {
  if (!list.length) return null;
  const pool = list.length > 1 && avoidId != null ? list.filter((t) => t.id !== avoidId) : list;
  const fresh = pool.filter((t) => t.lastPlayedAt == null);
  const sorted = [...pool].sort((a, b) => (a.lastPlayedAt ?? 0) - (b.lastPlayedAt ?? 0));
  const bucket = fresh.length ? fresh : sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2)));
  return bucket[Math.floor(Math.random() * bucket.length)];
}

function segmentTracks(segmentId: number, role: 'song' | 'jingle'): Track[] {
  const d = db();
  const ids = d.select({ id: schema.segmentTracks.trackId }).from(schema.segmentTracks)
    .where(and(eq(schema.segmentTracks.segmentId, segmentId), eq(schema.segmentTracks.role, role))).all().map((r) => r.id);
  return ids.length ? d.select().from(schema.tracks).where(inArray(schema.tracks.id, ids)).all() : [];
}

function logged(occurrence: string, kind: Kind) {
  return db().select({ id: schema.playLog.id }).from(schema.playLog)
    .where(and(eq(schema.playLog.occurrence, occurrence), eq(schema.playLog.kind, kind))).get();
}

function hand(track: Track, kind: Kind, o: Slot, segmentName: string, start: number): NextItem {
  const d = db();
  const now = Date.now();
  const row = d.insert(schema.playLog).values({
    trackId: track.id, segmentId: o.segmentId, ruleId: o.ruleId, occurrence: o.key, stream: o.stream, kind,
    requestedAt: now, expectedStart: start, durationSec: track.durationSec,
  }).returning({ id: schema.playLog.id }).get();
  d.update(schema.tracks).set({ lastPlayedAt: now }).where(eq(schema.tracks.id, track.id)).run();
  return {
    logId: row.id, kind, trackId: track.id, title: track.title, artist: track.artist,
    file: path.join(LIBRARY_DIR, track.file), segment: segmentName, expectedStart: start,
  };
}

/** What is on air at t, skipping singles that were already handed out. */
function onAirAt(t: number, stream: string): Occurrence | null {
  const d = db();
  let list = occurrences(liveRules(stream, t), t, t + 1).filter((o) => o.start <= t && t < o.end);
  for (;;) {
    const w = winner(list);
    if (!w) return null;
    const seg = d.select({ kind: schema.segments.kind }).from(schema.segments).where(eq(schema.segments.id, w.segmentId)).get();
    if (seg?.kind !== 'single' || !logged(w.key, 'song')) return w;
    list = list.filter((o) => o !== w);
  }
}

const cued = new Map<string, { at: number; n: number }>();

/**
 * True when liquidsoap should cut what is playing: a punctual single has reached its start time and is not on air
 * yet. Asked every 2 s; at most three cuts per block, 6 s apart (one cut may land on a song fetched ahead of time).
 */
export function cueSkip(stream: string, now = Date.now()): boolean {
  if (currentLive(now)) return false; // the studio is on air, the single waits
  const d = db();
  // not onAirAt: the single may already have been handed out ahead of time and still be waiting behind the song
  const o = winner(occurrences(liveRules(stream, now), now, now + 1).filter((x) => x.start <= now && now < x.end));
  if (!o) return false;
  const rule = d.select().from(schema.rules).where(eq(schema.rules.id, o.ruleId)).get();
  const seg = d.select().from(schema.segments).where(eq(schema.segments.id, o.segmentId)).get();
  if (seg?.kind !== 'single' || !rule?.punctual) return false;
  const started = d.select({ id: schema.playLog.id }).from(schema.playLog).where(and(eq(schema.playLog.occurrence, o.key), isNotNull(schema.playLog.startedAt))).get();
  if (started) return false;
  const c = cued.get(o.key) ?? { at: 0, n: 0 };
  if (c.n >= 3 || now - c.at < 6000) return false;
  cued.set(o.key, { at: now, n: c.n + 1 });
  return true;
}

export function nextItem(stream: string, now = Date.now()): NextItem | null {
  const d = db();
  const last = d.select().from(schema.playLog).where(eq(schema.playLog.stream, stream)).orderBy(desc(schema.playLog.id)).limit(1).get();
  const lastEnd = last ? (last.startedAt ?? last.expectedStart) + last.durationSec * 1000 : 0;
  const t = Math.max(now, lastEnd);
  const recentLast = last && t - lastEnd < END_JINGLE_GRACE ? last : undefined;

  // what is on air at t: a rule, or else the Default segment. Each Default gap between rules is its own occurrence,
  // so Default's start/end jingles (if set) play around every segment.
  const on = onAirAt(t, stream);
  const dflt = `default:${stream}@`;
  let cur: Slot;
  if (on) cur = { ...on, stream };
  else {
    const st = d.select().from(schema.streams).where(eq(schema.streams.name, stream)).get();
    const def = st && d.select().from(schema.segments).where(eq(schema.segments.id, st.defaultSegmentId)).get();
    if (!def) return null;
    cur = { key: recentLast?.occurrence.startsWith(dflt) ? recentLast.occurrence : `${dflt}${t}`, ruleId: null, segmentId: def.id, stream };
  }

  // 1. end jingle of the segment that just went off air
  if (recentLast?.segmentId && recentLast.occurrence !== cur.key && recentLast.kind !== 'end_jingle') {
    const prev = d.select().from(schema.segments).where(eq(schema.segments.id, recentLast.segmentId)).get();
    const jingle = prev?.endJingleId ? d.select().from(schema.tracks).where(eq(schema.tracks.id, prev.endJingleId)).get() : undefined;
    if (prev && jingle && !logged(recentLast.occurrence, 'end_jingle')) {
      return hand(jingle, 'end_jingle', { key: recentLast.occurrence, ruleId: recentLast.ruleId, segmentId: prev.id, stream }, prev.name, t);
    }
  }

  // 2. the segment itself (Default with no songs → 204, liquidsoap uses its old folders)
  const seg = d.select().from(schema.segments).where(eq(schema.segments.id, cur.segmentId)).get();
  if (!seg) return null;

  // a single: its one file, nothing around it
  if (seg.kind === 'single') {
    const file = seg.trackId ? d.select().from(schema.tracks).where(eq(schema.tracks.id, seg.trackId)).get() : undefined;
    return file ? hand(file, 'song', cur, seg.name, t) : null;
  }

  // 3. start jingle
  if (seg.startJingleId && !logged(cur.key, 'start_jingle')) {
    const j = d.select().from(schema.tracks).where(eq(schema.tracks.id, seg.startJingleId)).get();
    if (j) return hand(j, 'start_jingle', cur, seg.name, t);
  }

  // 4. jingle every N songs
  const songs = segmentTracks(seg.id, 'song');
  const jingles = segmentTracks(seg.id, 'jingle');
  if (seg.jingleEvery > 0 && jingles.length) {
    const recent = d.select({ kind: schema.playLog.kind }).from(schema.playLog)
      .where(eq(schema.playLog.occurrence, cur.key)).orderBy(desc(schema.playLog.id)).limit(seg.jingleEvery).all();
    const songsInARow = recent.length === seg.jingleEvery && recent.every((r) => r.kind === 'song');
    if (songsInARow) {
      const j = bucketPick(jingles, last?.trackId);
      if (j) return hand(j, 'jingle', cur, seg.name, t);
    }
  }

  // 5. song
  const song = bucketPick(songs, last?.trackId);
  return song ? hand(song, 'song', cur, seg.name, t) : null;
}

/** Liquidsoap reports the moment an item really went on air; later estimates build on it. */
export function markStarted(logId: number, at = Date.now()) {
  db().update(schema.playLog).set({ startedAt: at }).where(eq(schema.playLog.id, logId)).run();
}
