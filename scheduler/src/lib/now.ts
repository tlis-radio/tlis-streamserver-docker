// What is on air right now, for the website. The curator is the only source:
//   live     the studio is connected. The episode comes from a Live block within 15 minutes of now; without one the
//            broadcast is "unplanned" and has no episode.
//   episode  a single file from the calendar is playing (a pre-recorded show)
//   music    the normal rotation: the current song
import { and, desc, eq, isNotNull } from 'drizzle-orm';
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
const NOBODY = { addedBy: null, segmentOwner: null };

/** The Live block that belongs to a broadcast running at `t`: one covering t, else the nearest within 15 minutes. */
export function liveBlockAt(stream: string, t: number) {
  const kinds = segmentKinds();
  const list = occurrences(calendarRules(stream).filter((r) => kinds.get(r.segmentId) === 'live'), t - SLACK, t + SLACK);
  const gap = (o: { start: number; end: number }) => (t < o.start ? o.start - t : t >= o.end ? t - o.end : 0);
  const o = list.sort((a, b) => gap(a) - gap(b))[0];
  return o ? db().select().from(schema.segments).where(eq(schema.segments.id, o.segmentId)).get() ?? null : null;
}

export function nowPlaying(stream: string, now = Date.now()): NowPlaying {
  const d = db();
  const main = listStreams().find((s) => s.isMain)?.name;
  const live = stream === main ? currentLive(now) : null;
  if (live) {
    const block = liveBlockAt(stream, now);
    return { state: 'live', title: block?.name ?? null, artist: null, episodeId: block?.episodeId ?? null, planned: !!block, startedAt: live.startedAt, segment: null, ...NOBODY };
  }
  const last = d.select().from(schema.playLog).where(and(eq(schema.playLog.stream, stream), isNotNull(schema.playLog.startedAt))).orderBy(desc(schema.playLog.startedAt)).limit(1).get();
  if (!last || now > last.startedAt! + last.durationSec * 1000 + 20_000) return { state: 'music', title: null, artist: null, episodeId: null, planned: false, startedAt: null, segment: null, ...NOBODY };
  const seg = last.segmentId ? d.select().from(schema.segments).where(eq(schema.segments.id, last.segmentId)).get() : undefined;
  const track = last.trackId ? d.select().from(schema.tracks).where(eq(schema.tracks.id, last.trackId)).get() : undefined;
  if (seg?.kind === 'single') return { state: 'episode', title: seg.name, artist: null, episodeId: seg.episodeId, planned: true, startedAt: last.startedAt, segment: null, ...NOBODY };
  const name = (id: string | null | undefined) => (id ? d.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, id)).get()?.name ?? null : null);
  const who = last.kind === 'song' ? { addedBy: name(track?.uploadedBy), segmentOwner: name(seg?.ownerId) } : NOBODY;
  return { state: 'music', title: track?.title ?? null, artist: track?.artist ?? null, episodeId: null, planned: false, startedAt: last.startedAt, segment: seg?.name ?? null, ...who };
}
