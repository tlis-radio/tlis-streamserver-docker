// Calendar blocks that are not playlists. Each one is a hidden segment (kind single | live) with exactly one rule:
//   single  one audio file (a library track or a CMS episode) played from start to end, above every playlist
//   live    a marker saying which episode the studio broadcast is; it plays nothing and has no priority
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { HttpError, type User } from './auth';
import { syncEpisode } from './cms';
import { EXPLICIT_HOURS, mayPlay } from './explicit';
import { removeFile } from './library';
import { ruleValues, SINGLE_PRIORITY } from './rules';
import { assertCanProgram, streamOf } from './streams';

export interface BlockInput {
  kind: 'single' | 'live'; stream?: string; title?: string;
  trackId?: number; episodeId?: string | null; // single: one of the two; live: episodeId optional
  date?: string | null; days?: number[]; repeat?: 'weekly' | 'once'; startMinute: number;
  lengthMin?: number; // live only (a single is as long as its file)
  punctual?: boolean;
}

export const SINGLE_COLOR = '#0891b2';
export const LIVE_COLOR = '#dc2626';

export async function createBlock(u: User, b: BlockInput) {
  const stream = streamOf(b.stream);
  assertCanProgram(u, stream);
  const d = db();
  if (b.kind === 'live') {
    const name = (b.title ?? '').trim().slice(0, 60) || 'Naživo';
    const v = ruleValues({ segmentId: 0, stream, name, days: b.days, date: b.date, startMinute: b.startMinute, lengthMin: b.lengthMin ?? 60, repeat: b.repeat ?? 'once' });
    return d.transaction((tx) => {
      const seg = tx.insert(schema.segments).values({ name, kind: 'live', color: LIVE_COLOR, episodeId: b.episodeId || null, jingleEvery: 0, ownerId: u.id, createdAt: Date.now() }).returning().get();
      return tx.insert(schema.rules).values({ ...v, segmentId: seg.id, createdBy: u.id, createdAt: Date.now() }).returning().get();
    });
  }
  const track = b.episodeId ? await syncEpisode(u, b.episodeId) : d.select().from(schema.tracks).where(eq(schema.tracks.id, Number(b.trackId))).get();
  if (!track) throw new HttpError(404, 'Skladba neexistuje.');
  if (!track.durationSec) throw new HttpError(400, 'Súbor nemá známu dĺžku, nedá sa naplánovať.');
  const name = (b.title ?? '').trim().slice(0, 60) || track.title;
  const v = ruleValues({ segmentId: 0, stream, name, date: b.date, startMinute: b.startMinute, lengthMin: Math.min(1440, Math.ceil(track.durationSec / 60)), repeat: 'once', punctual: b.punctual ?? true });
  if (v.expiresAt && !mayPlay(track, v.expiresAt - v.lengthMin * 60_000)) throw new HttpError(400, `Explicitná skladba smie hrať len ${EXPLICIT_HOURS}.`);
  cleanupEpisodes();
  return d.transaction((tx) => {
    const seg = tx.insert(schema.segments).values({
      name, kind: 'single', color: SINGLE_COLOR, trackId: track.id, episodeId: track.episodeId, jingleEvery: 0, ownerId: u.id, createdAt: Date.now(),
    }).returning().get();
    return tx.insert(schema.rules).values({ ...v, priority: SINGLE_PRIORITY, segmentId: seg.id, createdBy: u.id, createdAt: Date.now() }).returning().get();
  });
}

/** Removes CMS copies nothing will play any more (their block is over or deleted). The block itself stays as history. */
export function cleanupEpisodes(now = Date.now()) {
  const d = db();
  for (const t of d.select().from(schema.tracks).where(eq(schema.tracks.kind, 'episode')).all()) {
    if (now - t.createdAt < 3_600_000) continue; // just fetched, its block may not exist yet
    const segs = d.select({ id: schema.segments.id }).from(schema.segments).where(eq(schema.segments.trackId, t.id)).all();
    const pending = segs.some((s) => d.select().from(schema.rules).where(eq(schema.rules.segmentId, s.id)).all().some((r) => !r.expiresAt || r.expiresAt > now - 3_600_000));
    if (pending) continue;
    d.delete(schema.tracks).where(eq(schema.tracks.id, t.id)).run();
    removeFile(t.file);
  }
}
