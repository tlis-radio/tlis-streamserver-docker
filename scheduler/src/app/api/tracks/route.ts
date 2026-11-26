import { desc } from 'drizzle-orm';
import { db, schema } from '@/db';
import { route, requireUser, HttpError } from '@/lib/auth';
import { AUDIO_EXT, libraryPath, saveUpload, readTags } from '@/lib/library';
import path from 'node:path';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  return Response.json(db().select().from(schema.tracks).orderBy(desc(schema.tracks.id)).all());
});

/** Raw upload: body = the file, ?name=<original file name>&kind=song|jingle. Streams to disk, then reads the tags. */
export const POST = route(async (req) => {
  const u = await requireUser(req);
  const url = new URL(req.url);
  const name = url.searchParams.get('name') ?? '';
  const kind = url.searchParams.get('kind') === 'jingle' ? 'jingle' : 'song';
  if (!AUDIO_EXT.includes(path.extname(name).toLowerCase())) throw new HttpError(400, `Povolené formáty: ${AUDIO_EXT.join(', ')}`);
  if (!req.body) throw new HttpError(400, 'Prázdny súbor.');
  const rel = libraryPath(kind, name);
  const abs = await saveUpload(req.body, rel);
  const tags = await readTags(abs);
  const row = db().insert(schema.tracks).values({
    kind, file: rel, title: tags.title ?? path.basename(name, path.extname(name)), artist: tags.artist,
    durationSec: tags.durationSec, uploadedBy: u.id, createdAt: Date.now(),
  }).returning().get();
  return Response.json(row, { status: 201 });
});
