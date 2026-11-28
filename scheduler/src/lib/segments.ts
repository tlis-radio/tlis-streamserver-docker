// Segment read/write helpers shared by the routes.
// A segment is either a normal one (order_mode = shuffle: random songs + its jingles) or a Zostava
// (order_mode = sequence: its slots in a fixed order, see sequence_slots). Both are scheduled with the same rules.
import { and, eq, inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { HttpError, canEdit, type User } from './auth';
import { canEditDefault } from './streams';

export type Segment = typeof schema.segments.$inferSelect;
export type SlotRow = typeof schema.sequenceSlots.$inferSelect;

export interface SlotInput { type: 'segment' | 'track'; segmentId?: number | null; pick?: 'song' | 'jingle'; count?: number; trackId?: number | null }

export interface SegmentInput {
  name?: string; color?: string; jingleEvery?: number;
  startJingleId?: number | null; endJingleId?: number | null;
  songIds?: number[]; jingleIds?: number[];
  orderMode?: 'shuffle' | 'sequence'; // only when creating
  seqLoop?: boolean; slots?: SlotInput[]; // Zostava
}

export function loadSegment(id: number): Segment {
  const s = db().select().from(schema.segments).where(eq(schema.segments.id, id)).get();
  if (!s) throw new HttpError(404, 'Segment neexistuje.');
  return s;
}

/** Own segment, or "manage all"; a stream's Default also by the roles listed on that stream. */
export function canEditSegment(u: User, s: Pick<Segment, 'id' | 'ownerId' | 'isDefault'>): boolean {
  if (canEdit(u, s.ownerId)) return true;
  if (!s.isDefault) return false;
  const st = db().select().from(schema.streams).where(eq(schema.streams.defaultSegmentId, s.id)).get();
  return !!st && canEditDefault(u, st.name);
}

export function assertCanEdit(u: User, s: Segment) {
  if (!canEditSegment(u, s)) throw new HttpError(403, s.isDefault ? 'Default tohto mountpointu môžu meniť len určené roly.' : 'Tento segment nie je tvoj.');
}

/** A Zostava's slots in play order. */
export function sequenceSlots(sequenceId: number): SlotRow[] {
  return db().select().from(schema.sequenceSlots).where(eq(schema.sequenceSlots.sequenceId, sequenceId)).orderBy(schema.sequenceSlots.position).all();
}

const slotOut = (x: SlotRow) => ({ type: x.type, segmentId: x.segmentId, pick: x.pick, count: x.count, trackId: x.trackId });

/** Every segment with its song/jingle ids (or slots, for a Zostava) and owner name. */
export function listSegments() {
  const d = db();
  const segs = d.select().from(schema.segments).all();
  const links = d.select().from(schema.segmentTracks).all();
  const slots = d.select().from(schema.sequenceSlots).orderBy(schema.sequenceSlots.position).all();
  const owners = new Map(d.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).all().map((u) => [u.id, u.name]));
  const defaults = new Map(d.select().from(schema.streams).all().map((s) => [s.defaultSegmentId, s.name]));
  return segs.map(({ seqState: _state, ...s }) => ({
    ...s,
    ownerName: s.ownerId ? owners.get(s.ownerId) ?? null : null,
    defaultOf: defaults.get(s.id) ?? null, // stream whose Default this is
    songIds: links.filter((l) => l.segmentId === s.id && l.role === 'song').sort((a, b) => a.position - b.position).map((l) => l.trackId),
    jingleIds: links.filter((l) => l.segmentId === s.id && l.role === 'jingle').map((l) => l.trackId),
    slots: slots.filter((x) => x.sequenceId === s.id).map(slotOut),
  }));
}

/** Song pool: music and recordings; jingle pool: jingles. Unknown ids are dropped. */
function existingIds(ids: number[] | undefined, role: 'song' | 'jingle'): number[] | undefined {
  if (!ids) return undefined;
  if (!ids.length) return [];
  const kinds: ('song' | 'jingle' | 'recording')[] = role === 'song' ? ['song', 'recording'] : ['jingle'];
  const rows = db().select({ id: schema.tracks.id }).from(schema.tracks)
    .where(and(inArray(schema.tracks.id, ids), inArray(schema.tracks.kind, kinds))).all();
  const ok = new Set(rows.map((r) => r.id));
  return [...new Set(ids)].filter((id) => ok.has(id));
}

/** Valid slots only: a segment slot points at a normal segment (no Zostava inside a Zostava), a track slot at a library file. */
type CleanSlot = Pick<SlotRow, 'type' | 'segmentId' | 'trackId' | 'pick' | 'count'>;
function cleanSlots(slots: SlotInput[] | undefined, selfId?: number): CleanSlot[] | undefined {
  if (!slots) return undefined;
  const d = db();
  const segIds = slots.filter((x) => x.type === 'segment' && x.segmentId != null).map((x) => Number(x.segmentId));
  const trackIds = slots.filter((x) => x.type === 'track' && x.trackId != null).map((x) => Number(x.trackId));
  const okSegs = new Set(segIds.length ? d.select({ id: schema.segments.id }).from(schema.segments)
    .where(and(inArray(schema.segments.id, segIds), eq(schema.segments.kind, 'playlist'), eq(schema.segments.orderMode, 'shuffle'))).all().map((r) => r.id) : []);
  const okTracks = new Set(trackIds.length ? d.select({ id: schema.tracks.id }).from(schema.tracks)
    .where(and(inArray(schema.tracks.id, trackIds), inArray(schema.tracks.kind, ['song', 'jingle', 'recording']))).all().map((r) => r.id) : []);
  return slots.slice(0, 500).flatMap((x): CleanSlot[] => {
    if (x.type === 'segment') {
      const id = Number(x.segmentId);
      if (!okSegs.has(id) || id === selfId) return [];
      return [{ type: 'segment', segmentId: id, trackId: null, pick: x.pick === 'jingle' ? 'jingle' : 'song', count: Math.max(1, Math.min(50, Math.round(Number(x.count) || 1))) }];
    }
    const id = Number(x.trackId);
    return okTracks.has(id) ? [{ type: 'track', segmentId: null, trackId: id, pick: 'song', count: 1 }] : [];
  });
}

/** Insert (no id) or update; replaces the song/jingle lists and the slots when given. */
export function saveSegment(u: User, input: SegmentInput, id?: number): number {
  const d = db();
  const fields = {
    ...(input.name !== undefined && { name: input.name.trim().slice(0, 60) || 'Bez názvu' }),
    ...(input.color !== undefined && /^#[0-9a-f]{6}$/i.test(input.color) && { color: input.color }),
    ...(input.jingleEvery !== undefined && { jingleEvery: Math.max(0, Math.min(50, Math.round(input.jingleEvery))) }),
    ...(input.startJingleId !== undefined && { startJingleId: input.startJingleId }),
    ...(input.endJingleId !== undefined && { endJingleId: input.endJingleId }),
    ...(input.seqLoop !== undefined && { seqLoop: !!input.seqLoop }),
  };
  const songs = existingIds(input.songIds, 'song');
  const jingles = existingIds(input.jingleIds, 'jingle');
  const slots = cleanSlots(input.slots, id);
  return d.transaction((tx) => {
    let segId = id;
    if (segId == null) {
      const orderMode = input.orderMode === 'sequence' ? 'sequence' as const : 'shuffle' as const;
      segId = tx.insert(schema.segments).values({
        name: 'Bez názvu', ...fields, orderMode, ...(orderMode === 'sequence' ? { jingleEvery: 0 } : {}), ownerId: u.id, createdAt: Date.now(),
      }).returning({ id: schema.segments.id }).get().id;
    } else if (Object.keys(fields).length) {
      tx.update(schema.segments).set(fields).where(eq(schema.segments.id, segId)).run();
    }
    for (const [role, list] of [['song', songs], ['jingle', jingles]] as const) {
      if (!list) continue;
      tx.delete(schema.segmentTracks).where(and(eq(schema.segmentTracks.segmentId, segId), eq(schema.segmentTracks.role, role))).run();
      list.forEach((trackId, position) => tx.insert(schema.segmentTracks).values({ segmentId: segId!, trackId, role, position }).run());
    }
    if (slots) {
      tx.delete(schema.sequenceSlots).where(eq(schema.sequenceSlots.sequenceId, segId)).run();
      slots.forEach((x, position) => tx.insert(schema.sequenceSlots).values({ ...x, sequenceId: segId!, position }).run());
    }
    return segId;
  });
}
