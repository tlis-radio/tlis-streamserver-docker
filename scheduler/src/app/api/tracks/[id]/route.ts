import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { route, requireUser, canEdit, HttpError } from '@/lib/auth';
import { removeFile } from '@/lib/library';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

function load(id: string) {
  const t = db().select().from(schema.tracks).where(eq(schema.tracks.id, Number(id))).get();
  if (!t) throw new HttpError(404, 'Skladba neexistuje.');
  return t;
}

/** Edit title / artist / kind. */
export const PATCH = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  const t = load((await params).id);
  if (!canEdit(u, t.uploadedBy)) throw new HttpError(403, 'Nie je tvoja.');
  const b = await req.json() as { title?: string; artist?: string | null; kind?: 'song' | 'jingle' };
  const row = db().update(schema.tracks).set({
    title: b.title?.trim() || t.title, artist: b.artist === undefined ? t.artist : b.artist,
    kind: b.kind === 'jingle' || b.kind === 'song' ? b.kind : t.kind,
  }).where(eq(schema.tracks.id, t.id)).returning().get();
  return Response.json(row);
});

export const DELETE = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  const t = load((await params).id);
  if (!canEdit(u, t.uploadedBy)) throw new HttpError(403, 'Nie je tvoja.');
  db().delete(schema.tracks).where(eq(schema.tracks.id, t.id)).run();
  removeFile(t.file);
  return new Response(null, { status: 204 });
});
