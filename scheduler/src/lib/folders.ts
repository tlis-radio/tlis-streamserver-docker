// Virtual library folders + tags. Folders are shared: anyone with access can create them and put their tracks in;
// renaming/deleting a folder needs "manage all" or being its creator.
import { and, eq, like, or } from 'drizzle-orm';
import { db, schema } from '@/db';
import { HttpError, canEdit, type User } from './auth';

/** "  Kordo // Chill/ " → "Kordo/Chill" */
export function cleanPath(p: unknown): string {
  return String(p ?? '').split('/').map((x) => x.trim().replace(/[\\<>:"|?*]/g, '').slice(0, 60)).filter(Boolean).join('/');
}

export function cleanTags(t: unknown): string[] {
  const list = Array.isArray(t) ? t : String(t ?? '').split(',');
  return [...new Set(list.map((x) => String(x).trim().toLowerCase().replace(/\s+/g, '-').slice(0, 30)).filter(Boolean))].slice(0, 20);
}

/** Genres keep their spelling; duplicates differing only in case are dropped. */
export function cleanGenres(g: unknown): string[] {
  // file tags often pack several genres into one value: "electronic; indie", "pop, rock"
  const list = (Array.isArray(g) ? g : [g ?? '']).flatMap((x) => String(x).split(/[;,]/));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of list) {
    const v = String(x).trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
  }
  return out.slice(0, 10);
}

export const parseTags = (s: string): string[] => { try { return JSON.parse(s) as string[]; } catch { return []; } };

/** Every folder path (explicit ones + every parent of every track's folder), with track counts (incl. subfolders). */
export function listFolders() {
  const d = db();
  const counts = new Map<string, number>();
  const add = (p: string, n: number) => {
    const parts = p.split('/');
    for (let i = 1; i <= parts.length; i++) { const k = parts.slice(0, i).join('/'); counts.set(k, (counts.get(k) ?? 0) + n); }
  };
  for (const f of d.select({ path: schema.folders.path }).from(schema.folders).all()) add(f.path, 0);
  for (const t of d.select({ folder: schema.tracks.folder }).from(schema.tracks).all()) if (t.folder) add(t.folder, 1);
  const owners = new Map(d.select().from(schema.folders).all().map((f) => [f.path, f.createdBy]));
  return [...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([path, tracks]) => ({ path, tracks, createdBy: owners.get(path) ?? null }));
}

export function createFolder(u: User, path: unknown) {
  const p = cleanPath(path);
  if (!p) throw new HttpError(400, 'Zadaj názov priečinka.');
  const parts = p.split('/');
  const d = db();
  for (let i = 1; i <= parts.length; i++) {
    d.insert(schema.folders).values({ path: parts.slice(0, i).join('/'), createdBy: u.id, createdAt: Date.now() }).onConflictDoNothing().run();
  }
  return p;
}

function assertFolderAdmin(u: User, path: string) {
  const f = db().select().from(schema.folders).where(eq(schema.folders.path, path)).get();
  if (!canEdit(u, f?.createdBy ?? null)) throw new HttpError(403, 'Tento priečinok môže meniť jeho autor alebo správca.');
}

const under = (path: string) => or(eq(schema.tracks.folder, path), like(schema.tracks.folder, `${path}/%`));
const underF = (path: string) => or(eq(schema.folders.path, path), like(schema.folders.path, `${path}/%`));
const rebase = (p: string, from: string, to: string) => (p === from ? to : to + p.slice(from.length));

/** Renames/moves a folder with everything inside it. */
export function renameFolder(u: User, fromRaw: unknown, toRaw: unknown) {
  const from = cleanPath(fromRaw), to = cleanPath(toRaw);
  if (!from || !to) throw new HttpError(400, 'Chýba cesta.');
  if (to === from || to.startsWith(`${from}/`)) throw new HttpError(400, 'Priečinok sa nedá presunúť sám do seba.');
  assertFolderAdmin(u, from);
  const d = db();
  d.transaction((tx) => {
    for (const t of tx.select({ id: schema.tracks.id, folder: schema.tracks.folder }).from(schema.tracks).where(under(from)).all()) {
      tx.update(schema.tracks).set({ folder: rebase(t.folder, from, to) }).where(eq(schema.tracks.id, t.id)).run();
    }
    for (const f of tx.select().from(schema.folders).where(underF(from)).all()) {
      tx.delete(schema.folders).where(eq(schema.folders.path, f.path)).run();
      tx.insert(schema.folders).values({ ...f, path: rebase(f.path, from, to) }).onConflictDoNothing().run();
    }
    // segments linked to the folder (or one inside it) follow it
    const sf = schema.segmentFolders;
    for (const l of tx.select().from(sf).all()) {
      if (l.folder !== from && !l.folder.startsWith(`${from}/`)) continue;
      tx.delete(sf).where(and(eq(sf.segmentId, l.segmentId), eq(sf.folder, l.folder), eq(sf.role, l.role))).run();
      tx.insert(sf).values({ ...l, folder: rebase(l.folder, from, to) }).onConflictDoNothing().run();
    }
  });
  createFolder(u, to); // make sure the parents exist
  return to;
}

/** Deletes an empty folder (and its empty subfolders). */
export function deleteFolder(u: User, pathRaw: unknown) {
  const path = cleanPath(pathRaw);
  assertFolderAdmin(u, path);
  const d = db();
  if (d.select({ id: schema.tracks.id }).from(schema.tracks).where(under(path)).get()) throw new HttpError(400, 'Priečinok nie je prázdny. Najprv presuň alebo zmaž skladby.');
  d.delete(schema.folders).where(underF(path)).run();
  d.delete(schema.segmentFolders).where(or(eq(schema.segmentFolders.folder, path), like(schema.segmentFolders.folder, `${path}/%`))).run();
}
