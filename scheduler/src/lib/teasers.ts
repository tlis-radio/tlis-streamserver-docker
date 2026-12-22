// Teasers: ads for events. Each belongs to one stream and is mixed between songs of whatever is on air there, with its
// jingle right before it, from its start (or right away) until the end of its last day.
// It never cuts into a show: not around a single file, nor inside a Zostava that plays once (see picker.ts).
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { HttpError, canEdit, type User } from './auth';
import { mayPlay } from './explicit';
import { assertCanProgram, streamOf } from './streams';

export type Teaser = typeof schema.teasers.$inferSelect;
export interface TeaserInput { stream?: string; name?: string; trackId?: number; jingleId?: number | null; startsAt?: number | null; endsAt?: number; everyMin?: number; enabled?: boolean }

/** Between any two teasers of a stream, so several events do not follow each other. */
const GAP = 10 * 60_000;

const lastRun = (where: ReturnType<typeof eq>) =>
  db().select({ at: schema.playLog.expectedStart }).from(schema.playLog).where(and(where, eq(schema.playLog.kind, 'teaser'))).orderBy(desc(schema.playLog.id)).limit(1).get()?.at ?? 0;

/** The teaser whose turn it is at t: due ones only, the longest silent first. */
export function dueTeaser(stream: string, t: number): { teaser: Teaser; track: typeof schema.tracks.$inferSelect } | null {
  const d = db();
  const live = d.select().from(schema.teasers).where(and(eq(schema.teasers.stream, stream), eq(schema.teasers.enabled, true))).all()
    .filter((x) => (x.startsAt ?? 0) <= t && t < x.endsAt).map((x) => ({ x, last: lastRun(eq(schema.playLog.teaserId, x.id)) }));
  if (!live.length || live.some((y) => t - y.last < GAP)) return null;
  for (const { x, last } of live.sort((a, b) => a.last - b.last)) {
    if (t - last < x.everyMin * 60_000) continue;
    const track = d.select().from(schema.tracks).where(eq(schema.tracks.id, x.trackId)).get();
    if (track && mayPlay(track, t)) return { teaser: x, track };
  }
  return null;
}

export function listTeasers(stream: string) {
  const d = db();
  const owners = new Map(d.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).all().map((u) => [u.id, u.name]));
  return d.select().from(schema.teasers).where(eq(schema.teasers.stream, stream)).orderBy(schema.teasers.endsAt).all().map((t) => {
    const plays = d.select({ at: schema.playLog.startedAt }).from(schema.playLog)
      .where(and(eq(schema.playLog.teaserId, t.id), eq(schema.playLog.kind, 'teaser'))).orderBy(desc(schema.playLog.id)).all().filter((p) => p.at);
    return { ...t, ownerName: t.createdBy ? owners.get(t.createdBy) ?? null : null, plays: plays.length, lastPlayedAt: plays[0]?.at ?? null };
  });
}

export function loadTeaser(id: number): Teaser {
  const t = db().select().from(schema.teasers).where(eq(schema.teasers.id, id)).get();
  if (!t) throw new HttpError(404, 'Teaser neexistuje.');
  return t;
}

export function assertCanEditTeaser(u: User, t: Teaser) {
  assertCanProgram(u, t.stream);
  if (!canEdit(u, t.createdBy)) throw new HttpError(403, 'Tento teaser nie je tvoj.');
}

function audio(id: unknown, what: string): number {
  const t = db().select({ id: schema.tracks.id }).from(schema.tracks)
    .where(and(eq(schema.tracks.id, Number(id)), inArray(schema.tracks.kind, ['song', 'jingle', 'recording']))).get();
  if (!t) throw new HttpError(400, `${what}: vyber zvukový súbor z knižnice.`);
  return t.id;
}

export function saveTeaser(u: User, b: TeaserInput, old?: Teaser): Teaser {
  const d = db();
  const stream = old?.stream ?? streamOf(b.stream);
  assertCanProgram(u, stream);
  const endsAt = Number(b.endsAt ?? old?.endsAt);
  const startsAt = b.startsAt === undefined ? old?.startsAt ?? null : b.startsAt ? Number(b.startsAt) : null;
  if (!endsAt) throw new HttpError(400, 'Vyber konečný dátum.');
  if (startsAt && startsAt >= endsAt) throw new HttpError(400, 'Koniec musí byť po začiatku.');
  const v = {
    stream, startsAt, endsAt,
    name: (b.name ?? old?.name ?? '').trim().slice(0, 60) || 'Teaser',
    trackId: b.trackId === undefined && old ? old.trackId : audio(b.trackId, 'Reklama'),
    jingleId: b.jingleId === undefined ? old?.jingleId ?? null : b.jingleId ? audio(b.jingleId, 'Jingle') : null,
    everyMin: Math.max(10, Math.min(1440, Math.round(Number(b.everyMin ?? old?.everyMin ?? 60)) || 60)),
    enabled: b.enabled ?? old?.enabled ?? true,
  };
  return old
    ? d.update(schema.teasers).set(v).where(eq(schema.teasers.id, old.id)).returning().get()
    : d.insert(schema.teasers).values({ ...v, createdBy: u.id, createdAt: Date.now() }).returning().get();
}
