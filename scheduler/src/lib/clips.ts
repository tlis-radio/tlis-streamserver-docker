// Strih: the saved projects of the clip editor (the `editor` container, served under /editor).
// A project is one JSON document made and read by the editor: layers, captions and, when it has audio, the episode
// and the part of it (a blank project has no episode).
// The curator keeps it, says who may change it, and knows nothing more about what is inside.
import { desc, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { HttpError, canEdit, type User } from './auth';

const P = schema.clipProjects;
const MAX_DOC = 2_000_000; // characters; a two-minute clip with every word timed is about 100 kB

export interface ClipInput { name?: string; doc?: unknown }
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
      id: p.id, name: p.name, episodeId: p.episodeId, template: p.template, ownerId: p.ownerId, ownerName: p.ownerName,
      updatedByName: p.updatedByName, createdAt: p.createdAt, updatedAt: p.updatedAt,
      episodeTitle: h.episodeTitle, durationMs: h.durationMs, captions: h.captions,
    };
  });
}

export function loadClip(id: number) {
  const p = db().select().from(P).where(eq(P.id, id)).get();
  if (!p) throw new HttpError(404, 'Projekt neexistuje.');
  return { ...p, doc: parse(p.doc) };
}

function clean(b: ClipInput) {
  const json = JSON.stringify(b.doc ?? null);
  const h = head(b.doc);
  if (!h.template || !h.durationMs) throw new HttpError(400, 'Projekt nemá šablónu alebo dĺžku.');
  if (json.length > MAX_DOC) throw new HttpError(413, 'Projekt je priveľký.');
  return { json, h };
}

export function createClip(u: User, b: ClipInput) {
  const { json, h } = clean(b);
  const now = Date.now();
  const name = String(b.name ?? '').trim().slice(0, 120) || h.episodeTitle || 'Nový klip';
  return db().insert(P).values({
    name, episodeId: h.episodeId, template: h.template, doc: json, ownerId: u.id, ownerName: u.name, updatedByName: u.name, createdAt: now, updatedAt: now,
  }).returning({ id: P.id }).get().id;
}

/** Anyone with access may edit (people finish each other's clips); the name and the document can come separately. */
export function saveClip(u: User, id: number, b: ClipInput) {
  const set: Partial<typeof P.$inferInsert> = { updatedAt: Date.now(), updatedByName: u.name };
  if (b.name !== undefined) {
    const name = String(b.name).trim().slice(0, 120);
    if (!name) throw new HttpError(400, 'Projekt potrebuje názov.');
    set.name = name;
  }
  if (b.doc !== undefined) {
    const { json, h } = clean(b);
    Object.assign(set, { doc: json, template: h.template, episodeId: h.episodeId });
  }
  if (!db().update(P).set(set).where(eq(P.id, id)).run().changes) throw new HttpError(404, 'Projekt neexistuje.');
}

export function deleteClip(u: User, id: number) {
  const p = loadClip(id);
  if (!canEdit(u, p.ownerId)) throw new HttpError(403, 'Projekt zmaže ten, kto ho založil, alebo kto upravuje všetko.');
  db().delete(P).where(eq(P.id, id)).run();
}
