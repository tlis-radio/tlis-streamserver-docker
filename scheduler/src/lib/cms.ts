// Episodes from the TLIS CMS (Directus), read with the logged-in user's own CMS token.
// Nothing is mirrored: an episode's audio is copied into the library only when someone puts it on the calendar,
// as a temporary file (track kind 'episode') that is removed again once nothing scheduled needs it.
import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { db, schema, LIBRARY_DIR } from '@/db';
import { CMS_URL, HttpError, type User } from './auth';
import { diagFetch } from './diag';
import { AUDIO_EXT, libraryPath, readTags, saveUpload } from './library';

export interface CmsEpisode { id: string; title: string; date: string | null; hasAudio: boolean; durationSec: number | null }
interface Dto { id: string | number; Title: string | null; Date: string | null; Audio: { id: string; duration?: number | null; filename_download?: string | null; type?: string | null } | null }

const FIELDS = 'id,Title,Date,Audio.id,Audio.duration,Audio.filename_download,Audio.type';

function cms(u: User, url: string) {
  if (!u.token) throw new HttpError(400, 'S API kľúčom sa do CMS nedá. Prihlás sa v prehliadači.');
  return diagFetch('cms', `${CMS_URL}${url}`, { headers: { Authorization: `Bearer ${u.token}` } });
}

// Directus reports audio length in seconds on some versions and milliseconds on others
const seconds = (d: number | null | undefined) => (d ? Math.round(d > 36_000 ? d / 1000 : d) : null);
const out = (e: Dto): CmsEpisode => ({ id: String(e.id), title: e.Title ?? 'Bez názvu', date: e.Date, hasAudio: !!e.Audio?.id, durationSec: seconds(e.Audio?.duration) });

/** Newest first; `q` searches the CMS. */
export async function searchEpisodes(u: User, q: string): Promise<CmsEpisode[]> {
  const r = await cms(u, `/items/Episodes?fields=${FIELDS}&sort=-Date&limit=40${q.trim() ? `&search=${encodeURIComponent(q.trim())}` : ''}`);
  if (!r.ok) throw new HttpError(502, `CMS neodpovedá (${r.status}).`);
  return ((await r.json()).data as Dto[]).map(out);
}

const EXT: Record<string, string> = { 'audio/mpeg': '.mp3', 'audio/flac': '.flac', 'audio/ogg': '.ogg', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/mp4': '.m4a', 'audio/aac': '.aac' };

/** The episode's audio as a library track: reuses an earlier copy, otherwise downloads it from the CMS. */
export async function syncEpisode(u: User, id: string) {
  const d = db();
  const have = d.select().from(schema.tracks).where(eq(schema.tracks.episodeId, id)).all().find((t) => fs.existsSync(path.join(LIBRARY_DIR, t.file)));
  if (have) return have;
  const r = await cms(u, `/items/Episodes/${encodeURIComponent(id)}?fields=${FIELDS}`);
  if (!r.ok) throw new HttpError(404, 'Epizóda v CMS neexistuje.');
  const e = (await r.json()).data as Dto;
  if (!e.Audio?.id) throw new HttpError(400, 'Epizóda v CMS nemá nahraté audio.');
  const file = await cms(u, `/assets/${e.Audio.id}`);
  if (!file.ok || !file.body) throw new HttpError(502, `Audio sa z CMS nepodarilo stiahnuť (${file.status}).`);
  let ext = path.extname(e.Audio.filename_download ?? '').toLowerCase();
  if (!AUDIO_EXT.includes(ext)) ext = EXT[(e.Audio.type ?? file.headers.get('content-type') ?? '').split(';')[0]] ?? '.mp3';
  const rel = libraryPath('episode', `cms-${e.id}${ext}`);
  const tags = await readTags(await saveUpload(file.body, rel));
  return d.insert(schema.tracks).values({
    kind: 'episode', file: rel, folder: '', title: e.Title ?? tags.title ?? 'Epizóda', artist: tags.artist, episodeId: String(e.id),
    durationSec: tags.durationSec || seconds(e.Audio.duration) || 0, uploadedBy: u.id, createdAt: Date.now(),
  }).returning().get();
}
