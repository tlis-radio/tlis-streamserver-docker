import { desc, eq, ne } from 'drizzle-orm';
import path from 'node:path';
import { db, schema } from '@/db';
import { route, requireUser, HttpError } from '@/lib/auth';
import { AUDIO_EXT, libraryPath, saveUpload, readTags } from '@/lib/library';
import { trackOut } from '@/lib/tracks';
import { cleanGenres, cleanPath, createFolder } from '@/lib/folders';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  // uploaderName: who added it (an API key / MCP upload counts as the key's owner)
  const rows = db().select({ t: schema.tracks, uploaderName: schema.users.name }).from(schema.tracks)
    .leftJoin(schema.users, eq(schema.users.id, schema.tracks.uploadedBy))
    .where(ne(schema.tracks.kind, 'episode')).orderBy(desc(schema.tracks.id)).all();
  return Response.json(rows.map((r) => ({ ...trackOut(r.t), uploaderName: r.uploaderName })));
});

/** Raw upload: body = the file, ?name=<file name>&kind=song|jingle|recording&folder=<library folder>. Streams to disk, then reads the tags. */
export const POST = route(async (req) => {
  const u = await requireUser(req);
  const url = new URL(req.url);
  const name = url.searchParams.get('name') ?? '';
  const k = url.searchParams.get('kind');
  const kind = k === 'jingle' || k === 'recording' ? k : 'song';
  const folder = cleanPath(url.searchParams.get('folder'));
  if (!AUDIO_EXT.includes(path.extname(name).toLowerCase())) throw new HttpError(400, `Povolené formáty: ${AUDIO_EXT.join(', ')}`);
  if (!req.body) throw new HttpError(400, 'Prázdny súbor.');
  if (folder) createFolder(u, folder);
  const rel = libraryPath(kind, name);
  const abs = await saveUpload(req.body, rel);
  const tags = await readTags(abs);
  const row = db().insert(schema.tracks).values({
    kind, file: rel, folder, title: tags.title ?? path.basename(name, path.extname(name)), artist: tags.artist, genres: JSON.stringify(cleanGenres(tags.genres)),
    durationSec: tags.durationSec, uploadedBy: u.id, createdAt: Date.now(),
  }).returning().get();
  return Response.json(trackOut(row), { status: 201 });
});
