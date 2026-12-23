import { desc, eq, notInArray } from 'drizzle-orm';
import fs from 'node:fs';
import path from 'node:path';
import { db, schema } from '@/db';
import { route, requireUser, HttpError } from '@/lib/auth';
import { AUDIO_EXT, IMAGE_EXT, VIDEO_EXT, fileKind, libraryPath, saveUpload, readTags, removeFile } from '@/lib/library';
import { duplicatesOf } from '@/lib/duplicates';
import { trackOut } from '@/lib/tracks';
import { cleanGenres, cleanPath, createFolder } from '@/lib/folders';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  // Without ?all=1 only what can go on air: every screen that builds the programme asks this way, so a picture or a
  // video can never be offered there. The Library screen and Strih ask for everything.
  const all = new URL(req.url).searchParams.get('all') === '1';
  // uploaderName: who added it (an API key / MCP upload counts as the key's owner)
  const rows = db().select({ t: schema.tracks, uploaderName: schema.users.name }).from(schema.tracks)
    .leftJoin(schema.users, eq(schema.users.id, schema.tracks.uploadedBy))
    .where(notInArray(schema.tracks.kind, all ? ['episode'] : ['episode', 'image', 'video'])).orderBy(desc(schema.tracks.id)).all();
  return Response.json(rows.map((r) => ({ ...trackOut(r.t), uploaderName: r.uploaderName })));
});

/** Raw upload: body = the file, ?name=<file name>&kind=song|jingle|recording&folder=<library folder>. Streams to disk, then reads the tags.
 *  A picture or a video is told by the file's ending, whatever `kind` says. */
export const POST = route(async (req) => {
  const u = await requireUser(req);
  const url = new URL(req.url);
  const name = url.searchParams.get('name') ?? '';
  const k = url.searchParams.get('kind');
  const what = fileKind(name);
  const kind = what === 'image' || what === 'video' ? what : k === 'jingle' || k === 'recording' ? k : 'song';
  const folder = cleanPath(url.searchParams.get('folder'));
  if (!what) throw new HttpError(400, `Povolené formáty: ${[...AUDIO_EXT, ...IMAGE_EXT, ...VIDEO_EXT].join(', ')}`);
  if (!req.body) throw new HttpError(400, 'Prázdny súbor.');
  if (folder) createFolder(u, folder);
  const rel = libraryPath(kind, name);
  const abs = await saveUpload(req.body, rel);
  // never keep a file that is not exactly what the browser sent
  const sent = Number(req.headers.get('content-length'));
  if (sent && fs.statSync(abs).size !== sent) {
    removeFile(rel);
    throw new HttpError(500, 'Súbor sa nenahral celý, skús to znova.');
  }
  // a picture has no tags and no length; a video has a length
  const tags = what === 'image' ? { durationSec: 0, title: null, artist: null, genres: [] as string[] } : await readTags(abs);
  const row = db().insert(schema.tracks).values({
    kind, file: rel, folder, title: tags.title ?? path.basename(name, path.extname(name)), artist: tags.artist, genres: JSON.stringify(cleanGenres(tags.genres)),
    durationSec: tags.durationSec, uploadedBy: u.id, createdAt: Date.now(),
  }).returning().get();
  // already in the library? The file is kept either way; the screen asks and deletes it again if the old one is used
  const duplicates = what === 'audio' ? duplicatesOf(row) : [];
  return Response.json({ ...trackOut(row), duplicates }, { status: 201 });
});
