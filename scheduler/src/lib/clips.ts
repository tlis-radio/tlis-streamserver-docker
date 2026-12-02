// Strih: the saved projects of the clip editor (the `editor` container, served under /editor).
// A project is one JSON document made and read by the editor: layers, captions and, when it has audio, the episode
// and the part of it (a blank project has no episode).
// The curator keeps it, says who may change it, and knows nothing more about what is inside.
//
// Live: `updatedAt` is the project's version. The open editor asks for it every second or two and takes a newer
// project at once (an agent or someone else changed it); a save says which version it was made from (`base`) and is
// refused with 409 when the project changed in between, so nobody's work is overwritten without them knowing.
// Folders are virtual, like the library's: a project's `folder` is a path, and a folder exists while a project is in it.
import { desc, eq, inArray, like, or, sql } from 'drizzle-orm';
import { db, schema } from '@/db';
import { HttpError, canEdit, type User } from './auth';
import { cleanPath } from './folders';

const P = schema.clipProjects;
const MAX_DOC = 2_000_000; // characters; a two-minute clip with every word timed is about 100 kB

export interface ClipInput { name?: string; doc?: unknown; folder?: unknown; base?: unknown }
interface DocHead { template?: unknown; episode?: { id?: unknown; title?: unknown } | null; source?: { from?: unknown; to?: unknown }; captions?: unknown }

function head(doc: unknown) {
  const d = (doc && typeof doc === 'object' ? doc : {}) as DocHead;
  const from = Number(d.source?.from), to = Number(d.source?.to);
  return {
    template: typeof d.template === 'string' ? d.template : '',
    episodeId: d.episode && d.episode.id != null ? String(d.episode.id) : null,
    episodeTitle: d.episode && typeof d.episode.title === 'string' ? d.episode.title : null,
    durationMs: Number.isFinite(from) && Number.isFinite(to) ? Math.max(0, to - from) : 0,
    captions: Array.isArray(d.captions) ? d.captions.length : 0,
  };
}

const parse = (json: string): unknown => { try { return JSON.parse(json); } catch { return null; } };

/** Everyone with access sees every project: clips are the station's, not one person's. */
export function listClips() {
  return db().select().from(P).orderBy(desc(P.updatedAt)).all().map((p) => {
    const h = head(parse(p.doc));
    return {
      id: p.id, name: p.name, folder: p.folder, episodeId: p.episodeId, template: p.template, ownerId: p.ownerId, ownerName: p.ownerName,
      updatedByName: p.updatedByName, updatedByAgent: p.updatedByAgent, createdAt: p.createdAt, updatedAt: p.updatedAt,
      episodeTitle: h.episodeTitle, durationMs: h.durationMs, captions: h.captions,
    };
  });
}

/** Changes whenever any project is made, changed, moved or deleted: the list asks for this, not for the whole list. */
export function clipsStamp() {
  const r = db().select({ n: sql<number>`count(*)`, last: sql<number>`coalesce(max(${P.updatedAt}), 0)` }).from(P).get();
  return `${r?.n ?? 0}:${r?.last ?? 0}`;
}

/** Folders with how many projects are inside, subfolders included; parents of a path are folders too. */
export function listClipFolders() {
  const count = new Map<string, number>();
  for (const { folder } of db().select({ folder: P.folder }).from(P).all()) {
    const parts = folder ? folder.split('/') : [];
    for (let i = 1; i <= parts.length; i++) { const k = parts.slice(0, i).join('/'); count.set(k, (count.get(k) ?? 0) + 1); }
  }
  return [...count].sort((a, b) => a[0].localeCompare(b[0], 'sk')).map(([path, projects]) => ({ path, projects }));
}

export function loadClip(id: number) {
  const p = db().select().from(P).where(eq(P.id, id)).get();
  if (!p) throw new HttpError(404, 'Projekt neexistuje.');
  return { ...p, doc: parse(p.doc) };
}

/** Only the version and who made it, for the open editor's check. */
export function clipVersion(id: number) {
  const p = db().select({ updatedAt: P.updatedAt, updatedByName: P.updatedByName, updatedByAgent: P.updatedByAgent }).from(P).where(eq(P.id, id)).get();
  if (!p) throw new HttpError(404, 'Projekt neexistuje.');
  return p;
}

function clean(doc: unknown) {
  const json = JSON.stringify(doc ?? null);
  const h = head(doc);
  if (!h.template || !h.durationMs) throw new HttpError(400, 'Projekt nemá šablónu alebo dĺžku.');
  if (json.length > MAX_DOC) throw new HttpError(413, 'Projekt je priveľký.');
  return { json, h };
}

export function createClip(u: User, b: ClipInput) {
  const { json, h } = clean(b.doc);
  const now = Date.now();
  const name = String(b.name ?? '').trim().slice(0, 120) || h.episodeTitle || 'Nový klip';
  return db().insert(P).values({
    name, folder: cleanPath(b.folder), episodeId: h.episodeId, template: h.template, doc: json, ownerId: u.id, ownerName: u.name,
    updatedByName: u.name, updatedByAgent: u.viaApiKey, createdAt: now, updatedAt: now,
  }).returning({ id: P.id }).get().id;
}

/** Anyone with access may edit (people finish each other's clips); name, folder and document can come separately.
 *  With `base` (the version the change was made from) a save over someone else's newer change is refused (409).
 *  Returns the new version. */
export function saveClip(u: User, id: number, b: ClipInput) {
  const cur = clipVersion(id);
  if (b.base !== undefined && b.base !== null && Number(b.base) !== cur.updatedAt) {
    throw new HttpError(409, `Projekt medzitým zmenil ${cur.updatedByName ?? 'niekto iný'}${cur.updatedByAgent ? ' (agent)' : ''}.`);
  }
  // always newer than before, even for two saves in the same millisecond
  const updatedAt = Math.max(Date.now(), cur.updatedAt + 1);
  const set: Partial<typeof P.$inferInsert> = { updatedAt, updatedByName: u.name, updatedByAgent: u.viaApiKey };
  if (b.name !== undefined) {
    const name = String(b.name).trim().slice(0, 120);
    if (!name) throw new HttpError(400, 'Projekt potrebuje názov.');
    set.name = name;
  }
  if (b.folder !== undefined) set.folder = cleanPath(b.folder);
  if (b.doc !== undefined) {
    const { json, h } = clean(b.doc);
    Object.assign(set, { doc: json, template: h.template, episodeId: h.episodeId });
  }
  db().update(P).set(set).where(eq(P.id, id)).run();
  return updatedAt;
}

/** Projects into a folder ('' = top level). */
export function moveClips(u: User, ids: unknown[], folderRaw: unknown) {
  const folder = cleanPath(folderRaw);
  const list = ids.map(Number).filter((x) => Number.isInteger(x));
  if (!list.length) return 0;
  return db().update(P).set({ folder, updatedAt: Date.now(), updatedByName: u.name, updatedByAgent: u.viaApiKey }).where(inArray(P.id, list)).run().changes;
}

/** A folder gets another path; its subfolders go with it. */
export function renameClipFolder(u: User, fromRaw: unknown, toRaw: unknown) {
  const from = cleanPath(fromRaw), to = cleanPath(toRaw);
  if (!from) throw new HttpError(400, 'Ktorý priečinok?');
  if (!to) throw new HttpError(400, 'Priečinok potrebuje názov.');
  if (to === from || to.startsWith(`${from}/`)) throw new HttpError(400, 'Priečinok nemôže ísť sám do seba.');
  const d = db();
  const rows = d.select({ id: P.id, folder: P.folder }).from(P).where(or(eq(P.folder, from), like(P.folder, `${from}/%`))).all();
  const now = Date.now();
  d.transaction((tx) => {
    for (const r of rows) tx.update(P).set({ folder: to + r.folder.slice(from.length), updatedAt: now, updatedByName: u.name, updatedByAgent: u.viaApiKey }).where(eq(P.id, r.id)).run();
  });
  return rows.length;
}

export function deleteClip(u: User, id: number) {
  const p = loadClip(id);
  if (!canEdit(u, p.ownerId)) throw new HttpError(403, 'Projekt zmaže ten, kto ho založil, alebo kto upravuje všetko.');
  db().delete(P).where(eq(P.id, id)).run();
}

/** A copy of a project (same folder unless told otherwise), named "… (kópia)"; the copy belongs to whoever made it. */
export function duplicateClip(u: User, id: number, name?: unknown, folder?: unknown) {
  const p = loadClip(id);
  const n = String(name ?? '').trim() || `${p.name} (kópia)`.slice(0, 120);
  return createClip(u, { name: n, doc: p.doc, folder: folder === undefined ? p.folder : folder });
}
