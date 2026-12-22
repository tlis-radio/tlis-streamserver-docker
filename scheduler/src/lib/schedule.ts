// Which segment is on air at time t (per stream). The time math is in occurrences.ts, the shares in share.ts.
import { and, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { occurrences, type Occurrence, type Rule } from './occurrences';
import { byPriority, split } from './share';

export * from './occurrences';

const DAY = 86_400_000;

/** Segment id → kind (playlist | single | live). */
export function segmentKinds() {
  return new Map(db().select({ id: schema.segments.id, kind: schema.segments.kind }).from(schema.segments).all().map((s) => [s.id, s.kind]));
}

/**
 * Rules of one stream that put audio on air and can still produce occurrences (once-rules that ended over a week ago
 * are skipped). Live markers are not here: they play nothing.
 */
export function liveRules(stream: string, now = Date.now()): Rule[] {
  const kinds = segmentKinds();
  return db().select().from(schema.rules).where(eq(schema.rules.stream, stream)).all()
    .filter((r) => kinds.get(r.segmentId) !== 'live' && (!r.expiresAt || r.expiresAt > now - 7 * DAY));
}

/** Every rule of a stream, past ones and Live markers included: what the calendar draws. */
export const calendarRules = (stream: string): Rule[] => db().select().from(schema.rules).where(eq(schema.rules.stream, stream)).all();

export const winner = (list: Occurrence[]): Occurrence | null => [...list].sort(byPriority)[0] ?? null;

/** False when the stream's Default has no songs: then it cannot take the rest of a split. */
export function defaultPlays(stream: string): boolean {
  const { streams, segmentTracks } = schema;
  return !!db().select({ id: segmentTracks.trackId }).from(streams)
    .innerJoin(segmentTracks, and(eq(segmentTracks.segmentId, streams.defaultSegmentId), eq(segmentTracks.role, 'song'))).where(eq(streams.name, stream)).get();
}

/** Everything on air at t with its share of the songs, highest priority first; `o` null = the Default. */
export const splitAt = (t: number, stream: string) =>
  split(occurrences(liveRules(stream, t), t, t + 1).filter((o) => o.start <= t && t < o.end), defaultPlays(stream));
