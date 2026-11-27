// Admin only: the server downloads a file from a URL into the library (bulk moves from another server, e.g. the old
// fallback-music folders, without passing gigabytes through someone's laptop).
// Body: { url, name, folder?, kind? }. Idempotent per folder + file name: a second call returns the existing track.
import path from 'node:path';
import { and, eq, like } from 'drizzle-orm';
import { db, schema } from '@/db';
import { route, requireAdmin, HttpError } from '@/lib/auth';
import { AUDIO_EXT, cleanFileName, freeBytes, libraryPath, saveUpload, readTags } from '@/lib/library';
import { trackOut } from '@/lib/tracks';
import { cleanGenres, cleanPath, createFolder } from '@/lib/folders';

export const dynamic = 'force-dynamic';

const MIN_FREE = 2e9; // keep 2 GB free on the volume, it is shared with the rest of the server

export const POST = route(async (req) => {
  const u = await requireAdmin(req);
  const b = await req.json() as { url?: string; name?: string; folder?: string; kind?: string };
  const name = (b.name ?? '').trim();
  const kind = b.kind === 'jingle' ? 'jingle' : 'song';
  const folder = cleanPath(b.folder);
  let src: URL;
  try { src = new URL(b.url ?? ''); } catch { throw new HttpError(400, 'Neplatná URL.'); }
  if (src.protocol !== 'https:' && src.protocol !== 'http:') throw new HttpError(400, 'Len http(s) URL.');
  if (!AUDIO_EXT.includes(path.extname(name).toLowerCase())) throw new HttpError(400, `Povolené formáty: ${AUDIO_EXT.join(', ')}`);

  const d = db();
  const existing = d.select().from(schema.tracks)
    .where(and(eq(schema.tracks.folder, folder), eq(schema.tracks.kind, kind), like(schema.tracks.file, `%-${cleanFileName(name)}`))).get();
  if (existing) return Response.json({ ...trackOut(existing), existed: true });

  if (freeBytes() < MIN_FREE) throw new HttpError(507, 'Na disku ostávajú menej ako 2 GB.');
  const res = await fetch(src);
  if (!res.ok || !res.body) throw new HttpError(502, `Zdroj vrátil ${res.status}.`);
  if (folder) createFolder(u, folder);
  const rel = libraryPath(kind, name);
  const abs = await saveUpload(res.body, rel);
  const tags = await readTags(abs);
  const row = d.insert(schema.tracks).values({
    kind, file: rel, folder, title: tags.title ?? path.basename(name, path.extname(name)), artist: tags.artist, genres: JSON.stringify(cleanGenres(tags.genres)),
    durationSec: tags.durationSec, uploadedBy: u.id, createdAt: Date.now(),
  }).returning().get();
  return Response.json(trackOut(row), { status: 201 });
});
