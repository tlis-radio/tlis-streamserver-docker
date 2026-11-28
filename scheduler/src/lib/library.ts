// Audio files on the data volume. Uploads are streamed straight to disk (DJ sets can be hundreds of MB).
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseFile } from 'music-metadata';
import { LIBRARY_DIR } from '@/db';

export const AUDIO_EXT = ['.mp3', '.flac', '.ogg', '.opus', '.wav', '.m4a', '.aac'];

/** Safe, unique relative path inside the library: "<kind>s/<timestamp>-<clean name>". */
export function libraryPath(kind: 'song' | 'jingle' | 'recording' | 'episode', originalName: string): string {
  const ext = path.extname(originalName).toLowerCase();
  const base = path.basename(originalName, path.extname(originalName))
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9._ -]+/g, '').trim().slice(0, 100) || 'audio';
  return `${kind}s/${Date.now()}-${base}${ext}`;
}

export async function saveUpload(body: ReadableStream<Uint8Array>, rel: string) {
  const abs = path.join(LIBRARY_DIR, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  try {
    await pipeline(Readable.fromWeb(body as import('node:stream/web').ReadableStream<Uint8Array>), fs.createWriteStream(abs));
  } catch (e) {
    fs.rmSync(abs, { force: true });
    throw e;
  }
  return abs;
}

export async function readTags(abs: string) {
  try {
    const m = await parseFile(abs, { duration: true });
    return {
      durationSec: Math.round(m.format.duration ?? 0), title: m.common.title ?? null, artist: m.common.artist ?? null,
      genres: (m.common.genre ?? []).map((g) => g.trim()).filter(Boolean),
    };
  } catch {
    return { durationSec: 0, title: null, artist: null, genres: [] as string[] };
  }
}

export function removeFile(rel: string) {
  const abs = path.join(LIBRARY_DIR, rel);
  if (abs.startsWith(LIBRARY_DIR + path.sep)) fs.rmSync(abs, { force: true });
}
