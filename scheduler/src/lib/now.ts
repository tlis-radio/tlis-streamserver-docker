// What is on air right now, for the website. The curator is the only source:
//   live     the studio is connected. The episode comes from a Live block within 15 minutes of now; without one the
//            broadcast is "unplanned" and has no episode.
//   episode  a single file from the calendar is playing (a pre-recorded show)
//   music    the normal rotation: the current song
import { and, desc, eq, isNotNull, ne } from 'drizzle-orm';
import { db, schema } from '@/db';
import { currentLive } from './live';
import { calendarRules, occurrences, segmentKinds } from './schedule';
import { listStreams } from './streams';

const SLACK = 15 * 60_000;

export interface NowPlaying {
  state: 'live' | 'episode' | 'music';
  title: string | null; artist: string | null;
  episodeId: string | null; planned: boolean; // live: false = nobody put it in the calendar
  startedAt: number | null; segment: string | null;
  addedBy: string | null; segmentOwner: string | null; // music only: who put the song in the library, and whose segment it plays in
}
/** The same thing for our own records: which play it is and when it ends. */
export interface OnAirItem { key: string; trackId: number | null; segmentId: number | null; endsAt: number | null }
export interface PlayedSong { title: string; artist: string | null; startedAt: number; segment: string | null; addedBy: string | null; segmentOwner: string | null }
const NOBODY = { addedBy: null, segmentOwner: null };

/** The Live block that belongs to a broadcast running at `t`: one covering t, else the nearest within 15 minutes. */
export function liveBlockAt(stream: string, t: number) {
  const kinds = segmentKinds();
  const list = occurrences(calendarRules(stream).filter((r) => kinds.get(r.segmentId) === 'live'), t - SLACK, t + SLACK);
  const gap = (o: { start: number; end: number }) => (t < o.start ? o.start - t : t >= o.end ? t - o.end : 0);
  const o = list.sort((a, b) => gap(a) - gap(b))[0];
  return o ? db().select().from(schema.segments).where(eq(schema.segments.id, o.segmentId)).get() ?? null : null;
}

const userName = (id: string | null | undefined) => (id ? db().select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, id)).get()?.name ?? null : null);

export const nowPlaying = (stream: string, now = Date.now()): NowPlaying => onAir(stream, now).now;

/** A segment's name as the website may show it. */
const webName = (seg: { name: string; webHidden: boolean } | null | undefined) => (seg && !seg.webHidden ? seg.name : null);

// songsOnly (the website): jingles and teasers are passed over, the song before them stays on
export function onAir(stream: string, now = Date.now(), songsOnly = false): { now: NowPlaying; item: OnAirItem } {
  const d = db();
  const main = listStreams().find((s) => s.isMain)?.name;
  const live = stream === main ? currentLive(now) : null;
  if (live) {
    const block = liveBlockAt(stream, now);
    return {
      now: { state: 'live', title: block?.name ?? null, artist: null, episodeId: block?.episodeId ?? null, planned: !!block, startedAt: live.startedAt, segment: null, ...NOBODY },
      item: { key: `live:${live.startedAt}`, trackId: null, segmentId: block?.id ?? null, endsAt: null },
    };
  }
  const last = d.select().from(schema.playLog).where(and(eq(schema.playLog.stream, stream), isNotNull(schema.playLog.startedAt), songsOnly ? eq(schema.playLog.kind, 'song') : undefined)).orderBy(desc(schema.playLog.startedAt)).limit(1).get();
  if (!last || now > last.startedAt! + last.durationSec * 1000 + (songsOnly ? 90_000 : 20_000)) {
    return { now: { state: 'music', title: null, artist: null, episodeId: null, planned: false, startedAt: null, segment: null, ...NOBODY }, item: { key: 'none', trackId: null, segmentId: null, endsAt: null } };
  }
  const item = { key: `log:${last.id}`, trackId: last.trackId, segmentId: last.segmentId, endsAt: last.startedAt! + last.durationSec * 1000 };
  const seg = last.segmentId ? d.select().from(schema.segments).where(eq(schema.segments.id, last.segmentId)).get() : undefined;
  const track = last.trackId ? d.select().from(schema.tracks).where(eq(schema.tracks.id, last.trackId)).get() : undefined;
  if (seg?.kind === 'single') return { now: { state: 'episode', title: seg.name, artist: null, episodeId: seg.episodeId, planned: true, startedAt: last.startedAt, segment: null, ...NOBODY }, item };
  const who = last.kind === 'song' ? { addedBy: userName(track?.uploadedBy), segmentOwner: userName(seg?.ownerId) } : NOBODY;
  return { now: { state: 'music', title: track?.title ?? null, artist: track?.artist ?? null, episodeId: null, planned: false, startedAt: last.startedAt, segment: webName(seg), ...who }, item };
}

/** The last songs before the one on air, newest first. */
export function playedSongs(stream: string, limit = 5, now = Date.now()): PlayedSong[] {
  const pl = schema.playLog, { item } = onAir(stream, now, true);
  return db().select({ log: pl, track: schema.tracks, seg: schema.segments }).from(pl)
    .innerJoin(schema.tracks, eq(schema.tracks.id, pl.trackId)).leftJoin(schema.segments, eq(schema.segments.id, pl.segmentId))
    .where(and(eq(pl.stream, stream), eq(pl.kind, 'song'), isNotNull(pl.startedAt), ne(pl.id, item.key.startsWith('log:') ? Number(item.key.slice(4)) : 0)))
    .orderBy(desc(pl.startedAt)).limit(limit * 2).all()
    .filter((x) => x.seg?.kind !== 'single').slice(0, limit)
    .map((x) => ({ title: x.track.title, artist: x.track.artist, startedAt: x.log.startedAt!, segment: webName(x.seg), addedBy: userName(x.track.uploadedBy), segmentOwner: userName(x.seg?.ownerId) }));
}
