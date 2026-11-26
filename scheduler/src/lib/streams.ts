// Streams (mountpoints) live in the database: each has its own calendar (rules.stream = name), its own Default segment
// and its own Icecast mount /<name>.mp3 (public at curator.tlis.sk/stream/<name>.mp3).
import { and, asc, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { HttpError, type User } from './auth';

export type Stream = typeof schema.streams.$inferSelect;

/** Roles allowed to program each stream (empty list = open to every role with access). */
export function streamRoleMap(): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const r of db().select().from(schema.streamRoles).all()) m.set(r.stream, [...(m.get(r.stream) ?? []), r.roleId]);
  return m;
}

/** May add/edit/delete rules on this stream. */
export function canProgram(u: User, stream: string): boolean {
  if (u.manageAll) return true;
  const roles = streamRoleMap().get(stream) ?? [];
  return roles.length === 0 || (!!u.roleId && roles.includes(u.roleId));
}

/** May edit this stream's Default segment: managers, or a role explicitly listed on the stream. */
export function canEditDefault(u: User, stream: string): boolean {
  if (u.manageAll) return true;
  const roles = streamRoleMap().get(stream) ?? [];
  return !!u.roleId && roles.includes(u.roleId);
}

export function assertCanProgram(u: User, stream: string) {
  if (!canProgram(u, stream)) throw new HttpError(403, `Na /${stream}.mp3 tvoja rola nemôže plánovať.`);
}

export function setStreamRoles(stream: string, roleIds: string[]) {
  const d = db();
  d.transaction((tx) => {
    tx.delete(schema.streamRoles).where(eq(schema.streamRoles.stream, stream)).run();
    for (const roleId of [...new Set(roleIds)]) tx.insert(schema.streamRoles).values({ stream, roleId }).run();
  });
}
void and;

/** Main stream first, then by creation. */
export const listStreams = (): Stream[] =>
  db().select().from(schema.streams).orderBy(asc(schema.streams.createdAt)).all().sort((a, b) => Number(b.isMain) - Number(a.isMain));

/** Streams as the UI sees them: + the roles that may program each, and what this user may do there. */
export function streamsFor(u: User) {
  const roles = streamRoleMap();
  return listStreams().map((s) => ({ ...s, roleIds: roles.get(s.name) ?? [], canProgram: canProgram(u, s.name), canEditDefault: canEditDefault(u, s.name) }));
}

export const streamNames = () => listStreams().map((s) => s.name);
export const mainStream = () => listStreams()[0];

/** A known stream name, or the main stream. */
export function streamOf(name: string | null | undefined): string {
  const all = streamNames();
  return name && all.includes(name) ? name : all[0];
}

export function getStream(name: string): Stream {
  const s = db().select().from(schema.streams).where(eq(schema.streams.name, name)).get();
  if (!s) throw new HttpError(404, `stream ${name} neexistuje`);
  return s;
}

// names liquidsoap uses for the studio inputs (harbor), or Icecast paths
const RESERVED = ['studio', 'extra', 'admin', 'status'];

/** New stream + its own Default segment (owned by nobody, like the main one). Needs "manage all". */
export function createStream(u: User, name: string, title: string): Stream {
  if (!u.manageAll) throw new HttpError(403, 'Streamy spravujú len správcovia.');
  const slug = name.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{1,30}$/.test(slug)) throw new HttpError(400, 'Názov: 2–31 znakov, a-z, 0-9, - a _.');
  if (RESERVED.includes(slug)) throw new HttpError(400, `Názov „${slug}“ je rezervovaný.`);
  const d = db();
  if (d.select().from(schema.streams).where(eq(schema.streams.name, slug)).get()) throw new HttpError(400, 'Taký stream už existuje.');
  return d.transaction((tx) => {
    const def = tx.insert(schema.segments).values({ name: `Default · ${slug}`, isDefault: true, jingleEvery: 3, color: '#4b5563', createdAt: Date.now() })
      .returning({ id: schema.segments.id }).get();
    return tx.insert(schema.streams).values({ name: slug, title: title.trim().slice(0, 60) || slug, defaultSegmentId: def.id, createdAt: Date.now() }).returning().get();
  });
}

/** Removes a stream, its rules and its Default segment. The main stream can't be removed. */
export function deleteStream(u: User, name: string) {
  if (!u.manageAll) throw new HttpError(403, 'Streamy spravujú len správcovia.');
  const s = getStream(name);
  if (s.isMain) throw new HttpError(400, 'Hlavný stream sa nedá zmazať.');
  db().transaction((tx) => {
    tx.delete(schema.rules).where(eq(schema.rules.stream, s.name)).run();
    tx.delete(schema.streams).where(eq(schema.streams.name, s.name)).run();
    tx.delete(schema.segments).where(eq(schema.segments.id, s.defaultSegmentId)).run();
  });
}
