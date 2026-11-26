// Segment read/write helpers shared by the routes.
import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { HttpError, canEdit, type User } from './auth';

export type Segment = typeof schema.segments.$inferSelect;

export interface SegmentInput {
  name?: string; color?: string; jingleEvery?: number;
  startJingleId?: number | null; endJingleId?: number | null;
  songIds?: number[]; jingleIds?: number[];
}

export function loadSegment(id: number): Segment {
  const s = db().select().from(schema.segments).where(eq(schema.segments.id, id)).get();
  if (!s) throw new HttpError(404, 'Segment neexistuje.');
  return s;
}

export function assertCanEdit(u: User, s: Segment) {
  // the Default belongs to everyone who may manage all; its owner is nobody
  if (!canEdit(u, s.ownerId)) throw new HttpError(403, 'Tento segment nie je tvoj.');
}

/** Every segment with its song/jingle ids and owner name. */
export function listSegments() {
  const d = db();
  const segs = d.select().from(schema.segments).all();
  const links = d.select().from(schema.segmentTracks).all();
  const owners = new Map(d.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).all().map((u) => [u.id, u.name]));
  return segs.map((s) => ({
    ...s,
    ownerName: s.ownerId ? owners.get(s.ownerId) ?? null : null,
    songIds: links.filter((l) => l.segmentId === s.id && l.role === 'song').sort((a, b) => a.position - b.position).map((l) => l.trackId),
    jingleIds: links.filter((l) => l.segmentId === s.id && l.role === 'jingle').map((l) => l.trackId),
  }));
}

function existingIds(ids: number[] | undefined, kind: 'song' | 'jingle'): number[] | undefined {
  if (!ids) return undefined;
  if (!ids.length) return [];
  const rows = db().select({ id: schema.tracks.id }).from(schema.tracks)
    .where(and(inArray(schema.tracks.id, ids), eq(schema.tracks.kind, kind))).all();
  const ok = new Set(rows.map((r) => r.id));
  return [...new Set(ids)].filter((id) => ok.has(id));
}

/** Insert (no id) or update; replaces the song/jingle lists when given. */
export function saveSegment(u: User, input: SegmentInput, id?: number): number {
  const d = db();
  const fields = {
    ...(input.name !== undefined && { name: input.name.trim().slice(0, 60) || 'Bez názvu' }),
    ...(input.color !== undefined && /^#[0-9a-f]{6}$/i.test(input.color) && { color: input.color }),
    ...(input.jingleEvery !== undefined && { jingleEvery: Math.max(0, Math.min(50, Math.round(input.jingleEvery))) }),
    ...(input.startJingleId !== undefined && { startJingleId: input.startJingleId }),
    ...(input.endJingleId !== undefined && { endJingleId: input.endJingleId }),
  };
  const songs = existingIds(input.songIds, 'song');
  const jingles = existingIds(input.jingleIds, 'jingle');
  return d.transaction((tx) => {
    let segId = id;
    if (segId == null) {
      segId = tx.insert(schema.segments).values({ name: 'Bez názvu', ...fields, ownerId: u.id, createdAt: Date.now() })
        .returning({ id: schema.segments.id }).get().id;
    } else if (Object.keys(fields).length) {
      tx.update(schema.segments).set(fields).where(eq(schema.segments.id, segId)).run();
    }
    for (const [role, list] of [['song', songs], ['jingle', jingles]] as const) {
      if (!list) continue;
      tx.delete(schema.segmentTracks).where(and(eq(schema.segmentTracks.segmentId, segId), eq(schema.segmentTracks.role, role))).run();
      list.forEach((trackId, position) => tx.insert(schema.segmentTracks).values({ segmentId: segId!, trackId, role, position }).run());
    }
    return segId;
  });
}
