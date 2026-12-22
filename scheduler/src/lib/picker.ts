// What liquidsoap should play next. Liquidsoap asks (GET /api/liquidsoap/next) one item ahead of time, so we first
// estimate when that item will start (end of the previous item we handed out), then look at the calendar for that time.
//
// Order of decisions:
//   1. the previous segment just stopped being on air (ended, or a higher priority one took over)
//      → its end jingle ("Počúval si Chill hudbu"), once
//   2. no rule on air → the Default segment (24/7, below every rule); Default empty → 204 and liquidsoap
//      plays its offline sound
//   3. new occurrence → its start jingle ("A teraz Hard hudba"), once
//   4. N songs since the last jingle → one of the segment's jingles
//   5. otherwise a song
// A single (one file dropped on the calendar) is simpler: it is handed out once, with no jingles, and once it has
// been handed out its block counts as finished, so whatever lies under it plays again. If it is marked punctual,
// liquidsoap is told to cut the playing song at its start time (cueSkip), instead of waiting for the song to end.
// A Zostava plays its slots in order instead of steps 3–5 (see sequenceItem).
// Explicit tracks are never handed out outside their hours (explicit.ts), whatever asks for them. A segment left with
// nothing to play lets the layer below it play.
// Overlapping blocks can share the air (share.ts): the lowest of them is the host, its jingles, teasers and block key are
// used as if it were alone, and some of its songs are handed over to the ones above it.
// Teasers (teasers.ts) go between two songs of whatever is on air: jingle, then the ad.
// The song currently playing is always finished; a segment can overrun its end by up to one song.
//
// Shuffle: never-played tracks first; otherwise a random pick among the least recently played half. Picking strictly
// the oldest would freeze the first shuffle into a fixed order, the bucket keeps it random.
import { and, desc, eq, inArray, gte, isNotNull, notInArray } from 'drizzle-orm';
import path from 'node:path';
import { db, schema, LIBRARY_DIR } from '@/db';
import { mayPlay } from './explicit';
import { currentLive } from './live';
import { liveRules, occurrences, winner, type Occurrence } from './schedule';
import { split, turn, type Part } from './share';
import { sequenceSlots, type Segment } from './segments';
import { dueTeaser } from './teasers';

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

/** The segment's songs or jingles that may start at t. */
function segmentTracks(segmentId: number, role: 'song' | 'jingle', t: number): Track[] {
  const d = db();
  const ids = d.select({ id: schema.segmentTracks.trackId }).from(schema.segmentTracks)
    .where(and(eq(schema.segmentTracks.segmentId, segmentId), eq(schema.segmentTracks.role, role))).all().map((r) => r.id);
  return ids.length ? d.select().from(schema.tracks).where(inArray(schema.tracks.id, ids)).all().filter((x) => mayPlay(x, t)) : [];
}

/** One track, if it may start at t. */
function playable(id: number | null | undefined, t: number): Track | undefined {
  const x = id ? db().select().from(schema.tracks).where(eq(schema.tracks.id, id)).get() : undefined;
  return x && mayPlay(x, t) ? x : undefined;
}

function logged(occurrence: string, kind: Kind) {
  return db().select({ id: schema.playLog.id }).from(schema.playLog)
    .where(and(eq(schema.playLog.occurrence, occurrence), eq(schema.playLog.kind, kind))).get();
}

function hand(track: Track, kind: Kind, o: Slot, segmentName: string, start: number, teaserId: number | null = null): NextItem {
  const d = db();
  const now = Date.now();
  const row = d.insert(schema.playLog).values({
    trackId: track.id, segmentId: o.segmentId, ruleId: o.ruleId, teaserId, occurrence: o.key, stream: o.stream, kind,
    requestedAt: now, expectedStart: start, durationSec: track.durationSec,
  }).returning({ id: schema.playLog.id }).get();
  d.update(schema.tracks).set({ lastPlayedAt: now }).where(eq(schema.tracks.id, track.id)).run();
  return {
    logId: row.id, kind, trackId: track.id, title: track.title, artist: track.artist,
    file: path.join(LIBRARY_DIR, track.file), segment: segmentName, expectedStart: start,
  };
}

/** What shares the air at t, skipping singles that were already handed out (or are explicit at the wrong hour) and Zostavy that already played through. */
function onAirAt(t: number, stream: string, skip: Set<string>, defaultPlays: boolean): Part<Occurrence>[] {
  const d = db();
  const list = occurrences(liveRules(stream, t), t, t + 1).filter((o) => o.start <= t && t < o.end && !skip.has(o.key)).filter((o) => {
    const seg = d.select().from(schema.segments).where(eq(schema.segments.id, o.segmentId)).get();
    return seg?.kind === 'single' ? !logged(o.key, 'song') && !!playable(seg.trackId, t) : !seg || !sequenceFinished(seg, o.key);
  });
  return split(list, defaultPlays);
}

/** Of several blocks sharing the air at t, the one the next song comes from. Counted since a block last began or ended. */
function whoseTurn(parts: Part<Occurrence>[], stream: string, t: number): Part<Occurrence> {
  const since = Math.max(...occurrences(liveRules(stream, t), t - 86_400_000, t + 1).flatMap((o) => [o.start, o.end]).filter((x) => x <= t));
  const songs = db().select({ ruleId: schema.playLog.ruleId }).from(schema.playLog)
    .where(and(eq(schema.playLog.stream, stream), eq(schema.playLog.kind, 'song'), gte(schema.playLog.expectedStart, since)))
    .orderBy(desc(schema.playLog.id)).limit(500).all();
  const of = (x: { ruleId: number | null }) => parts.findIndex((p) => (p.o?.ruleId ?? null) === x.ruleId);
  const counts = parts.map(() => 0);
  for (const s of songs) { const i = of(s); if (i >= 0) counts[i]++; }
  return parts[turn(parts.map((p) => p.pct), counts, songs.length ? of(songs[0]) : -1)];
}

/** The segment a block key belongs to ("<ruleId>@…" or "default:<stream>@…"). */
function segmentOfKey(key: string): Segment | undefined {
  const d = db();
  const def = /^default:(.*)@/.exec(key);
  const id = def ? d.select({ id: schema.streams.defaultSegmentId }).from(schema.streams).where(eq(schema.streams.name, def[1])).get()?.id
    : d.select({ id: schema.rules.segmentId }).from(schema.rules).where(eq(schema.rules.id, Number(key.split('@')[0]))).get()?.id;
  return id == null ? undefined : d.select().from(schema.segments).where(eq(schema.segments.id, id)).get();
}

// ---------- Zostava (segment with order_mode = sequence) ----------
// Its slots play in order: a segment slot hands out `count` items from that segment (with its shuffle), a track slot
// its one file. Where it is (slot + items of that slot) is kept on the segment, so a repeating Zostava ("Začať odznova")
// continues where it stopped, also in its next calendar block; one set to "Skončiť" starts from slot 1 in every block
// and, after its last slot, lets the layer below play (like a single that was handed out). Empty slots are skipped.
// The segments' own jingle settings do not apply inside a Zostava: jingles are slots.

type SeqState = { occ: string; pos: number; n: number };
const seqStateOf = (s: Segment): SeqState | null => { try { return s.seqState ? JSON.parse(s.seqState) as SeqState : null; } catch { return null; } };
const saveSeqState = (id: number, st: SeqState) => db().update(schema.segments).set({ seqState: JSON.stringify(st) }).where(eq(schema.segments.id, id)).run();

function sequenceFinished(seg: Segment, key: string): boolean {
  if (seg.orderMode !== 'sequence' || seg.seqLoop) return false;
  const st = seqStateOf(seg);
  return !!st && st.occ === key && st.pos >= sequenceSlots(seg.id).length;
}

function sequenceItem(seg: Segment, cur: Slot, t: number, lastTrackId: number | null | undefined, logKey = cur.key): NextItem | null {
  const d = db();
  const slots = sequenceSlots(seg.id);
  const st = seqStateOf(seg);
  let { pos, n } = st && (st.occ === cur.key || seg.seqLoop) ? st : { pos: 0, n: 0 };
  // tracks already played in this block: a song in two segments of the same Zostava doesn't come twice in a row of slots
  const recent = new Set(d.select({ id: schema.playLog.trackId }).from(schema.playLog).where(eq(schema.playLog.occurrence, logKey))
    .orderBy(desc(schema.playLog.id)).limit(30).all().map((r) => r.id));
  for (let tries = 0; tries <= slots.length * 2 && slots.length; tries++) {
    if (pos >= slots.length) {
      if (!seg.seqLoop) break;
      pos = 0; n = 0;
    }
    const slot = slots[pos];
    let track: Track | null | undefined = null;
    if (slot.type === 'track') track = playable(slot.trackId, t);
    else if (slot.segmentId) {
      const pool = segmentTracks(slot.segmentId, slot.pick, t);
      const fresh = pool.filter((x) => !recent.has(x.id));
      track = bucketPick(fresh.length ? fresh : pool, lastTrackId);
    }
    if (!track) { pos++; n = 0; continue; } // empty slot
    n++;
    if (slot.type === 'track' || n >= slot.count) { pos++; n = 0; }
    saveSeqState(seg.id, { occ: cur.key, pos, n });
    return hand(track, track.kind === 'jingle' ? 'jingle' : 'song', { ...cur, key: logKey }, seg.name, t);
  }
  saveSeqState(seg.id, { occ: cur.key, pos: seg.seqLoop ? pos : slots.length, n: 0 });
  return null;
}

const cued = new Map<string, { at: number; n: number }>();
/** At most three cuts per thing, 6 s apart (one cut may land on a song fetched ahead of time). */
function cut(key: string, now: number): boolean {
  const c = cued.get(key) ?? { at: 0, n: 0 };
  if (c.n >= 3 || now - c.at < 6000) return false;
  cued.set(key, { at: now, n: c.n + 1 });
  return true;
}

/** An explicit track on air outside its hours: handed out in time, but the studio or an earlier cut moved it. */
function explicitLate(stream: string, now: number): number | null {
  const p = db().select({ id: schema.playLog.id, startedAt: schema.playLog.startedAt, explicit: schema.tracks.explicit }).from(schema.playLog)
    .innerJoin(schema.tracks, eq(schema.tracks.id, schema.playLog.trackId))
    .where(and(eq(schema.playLog.stream, stream), isNotNull(schema.playLog.startedAt))).orderBy(desc(schema.playLog.id)).limit(1).get();
  // a minute of tolerance: start times are estimates and a song must not be cut for its last seconds
  const ok = !p?.explicit || mayPlay({ explicit: true, durationSec: 0 }, now + 60_000) || mayPlay({ explicit: true, durationSec: 0 }, now - 60_000);
  return ok ? null : p.id;
}

/**
 * True when liquidsoap should cut what is playing: a punctual single has reached its start time and is not on air
 * yet, or an explicit track is playing outside its hours. Asked every 2 s.
 */
export function cueSkip(stream: string, now = Date.now()): boolean {
  if (currentLive(now)) return false; // the studio is on air, the single waits
  const late = explicitLate(stream, now);
  if (late != null && cut(`log:${late}`, now)) return true;
  const d = db();
  // not onAirAt: the single may already have been handed out ahead of time and still be waiting behind the song
  const o = winner(occurrences(liveRules(stream, now), now, now + 1).filter((x) => x.start <= now && now < x.end));
  if (!o) return false;
  const rule = d.select().from(schema.rules).where(eq(schema.rules.id, o.ruleId)).get();
  const seg = d.select().from(schema.segments).where(eq(schema.segments.id, o.segmentId)).get();
  if (seg?.kind !== 'single' || !rule?.punctual || !playable(seg.trackId, now)) return false;
  const started = d.select({ id: schema.playLog.id }).from(schema.playLog).where(and(eq(schema.playLog.occurrence, o.key), isNotNull(schema.playLog.startedAt))).get();
  if (started) return false;
  return cut(o.key, now);
}

/** `skip`: blocks that turned out to have nothing to play (an empty Zostava); the layer below plays instead. */
export function nextItem(stream: string, now = Date.now(), skip = new Set<string>()): NextItem | null {
  const d = db();
  const last = d.select().from(schema.playLog).where(eq(schema.playLog.stream, stream)).orderBy(desc(schema.playLog.id)).limit(1).get();
  const lastEnd = last ? (last.startedAt ?? last.expectedStart) + last.durationSec * 1000 : 0;
  const t = Math.max(now, lastEnd);
  const recentLast = last && t - lastEnd < END_JINGLE_GRACE ? last : undefined;

  // what is on air at t: a rule, or else the Default segment. Each Default gap between rules is its own occurrence,
  // so Default's start/end jingles (if set) play around every segment.
  const st = d.select().from(schema.streams).where(eq(schema.streams.name, stream)).get();
  const parts = onAirAt(t, stream, skip, !!st && segmentTracks(st.defaultSegmentId, 'song', t).length > 0);
  const on = parts[parts.length - 1].o; // the host

  const dflt = `default:${stream}@`;
  let cur: Slot;
  if (on) cur = { ...on, stream };
  else {
    const def = st && d.select().from(schema.segments).where(eq(schema.segments.id, st.defaultSegmentId)).get();
    if (!def) return null;
    cur = { key: recentLast?.occurrence.startsWith(dflt) ? recentLast.occurrence : `${dflt}${t}`, ruleId: null, segmentId: def.id, stream };
  }

  const seg = d.select().from(schema.segments).where(eq(schema.segments.id, cur.segmentId)).get();

  // a teaser's jingle was the last thing: its ad follows, still as part of the block it started in
  if (last?.kind === 'teaser_jingle' && last.teaserId && last.segmentId && seg?.kind !== 'single') {
    const ts = d.select().from(schema.teasers).where(eq(schema.teasers.id, last.teaserId)).get();
    const ad = playable(ts?.trackId, t);
    if (ts && ad) return hand(ad, 'teaser', { key: last.occurrence, ruleId: last.ruleId, segmentId: last.segmentId, stream }, ts.name, t, ts.id);
  }

  // 1. end jingle of the segment that just went off air
  if (recentLast?.segmentId && recentLast.occurrence !== cur.key && recentLast.kind !== 'end_jingle' && !parts.some((p) => p.o?.key === recentLast.occurrence)) {
    const prev = segmentOfKey(recentLast.occurrence);
    const jingle = playable(prev?.endJingleId, t);
    if (prev && jingle && !logged(recentLast.occurrence, 'end_jingle')) {
      return hand(jingle, 'end_jingle', { key: recentLast.occurrence, ruleId: recentLast.ruleId, segmentId: prev.id, stream }, prev.name, t);
    }
  }

  // 2. the segment itself (Default with no songs → 204, liquidsoap plays its offline sound)
  if (!seg) return null;

  // a single: its one file, nothing around it
  if (seg.kind === 'single') {
    const file = playable(seg.trackId, t);
    return file ? hand(file, 'song', cur, seg.name, t) : null;
  }

  // a teaser between two songs; a Zostava that plays once (a recorded event, a DJ set) is left alone
  if (recentLast?.kind === 'song' && !(seg.orderMode === 'sequence' && !seg.seqLoop)) {
    const due = dueTeaser(stream, t);
    if (due) {
      const jingle = playable(due.teaser.jingleId, t);
      return jingle ? hand(jingle, 'teaser_jingle', cur, due.teaser.name, t, due.teaser.id) : hand(due.track, 'teaser', cur, due.teaser.name, t, due.teaser.id);
    }
  }

  // sharing the air: this song may belong to one of the blocks above the host
  const next = parts.length > 1 ? whoseTurn(parts, stream, t).o : on;
  const guest = next !== on && next ? next : null;
  const guestItem = (g: Occurrence): NextItem | null => {
    const gs = d.select().from(schema.segments).where(eq(schema.segments.id, g.segmentId)).get()!;
    const slot = { ...g, stream };
    const song = gs.orderMode === 'sequence' ? null : bucketPick(segmentTracks(gs.id, 'song', t), last?.trackId);
    const item = gs.orderMode === 'sequence' ? sequenceItem(gs, slot, t, last?.trackId, cur.key) : song && hand(song, 'song', { ...slot, key: cur.key }, gs.name, t);
    if (item) return item;
    skip.add(g.key); // nothing to play: the others take its share
    return nextItem(stream, now, skip);
  };

  // a Zostava: its slots in order; nothing (left) to play → the layer below this block
  if (seg.orderMode === 'sequence') {
    if (guest) return guestItem(guest);
    const item = sequenceItem(seg, cur, t, last?.trackId);
    if (item || cur.ruleId == null) return item;
    skip.add(cur.key);
    return nextItem(stream, now, skip);
  }

  const songs = segmentTracks(seg.id, 'song', t);
  const below = () => { skip.add(cur.key); return nextItem(stream, now, skip); };
  // it has songs, but all of them are explicit and it is daytime: not even its start jingle
  if (!songs.length && cur.ruleId != null && d.select({ id: schema.segmentTracks.trackId }).from(schema.segmentTracks)
    .where(and(eq(schema.segmentTracks.segmentId, seg.id), eq(schema.segmentTracks.role, 'song'))).get()) return below();

  // 3. start jingle
  if (seg.startJingleId && !logged(cur.key, 'start_jingle')) {
    const j = playable(seg.startJingleId, t);
    if (j) return hand(j, 'start_jingle', cur, seg.name, t);
  }

  // 4. jingle every N songs
  const jingles = segmentTracks(seg.id, 'jingle', t);
  if (seg.jingleEvery > 0 && jingles.length) {
    const recent = d.select({ kind: schema.playLog.kind }).from(schema.playLog)
      .where(and(eq(schema.playLog.occurrence, cur.key), notInArray(schema.playLog.kind, ['teaser', 'teaser_jingle'])))
      .orderBy(desc(schema.playLog.id)).limit(seg.jingleEvery).all();
    const songsInARow = recent.length === seg.jingleEvery && recent.every((r) => r.kind === 'song');
    if (songsInARow) {
      const j = bucketPick(jingles, last?.trackId);
      if (j) return hand(j, 'jingle', cur, seg.name, t);
    }
  }

  // 5. song
  if (guest) return guestItem(guest);
  const song = bucketPick(songs, last?.trackId);
  if (song) return hand(song, 'song', cur, seg.name, t);
  return cur.ruleId == null ? null : below(); // an empty segment: whatever lies under it
}

/** Liquidsoap reports the moment an item really went on air; later estimates build on it. */
export function markStarted(logId: number, at = Date.now()) {
  db().update(schema.playLog).set({ startedAt: at }).where(eq(schema.playLog.id, logId)).run();
}
