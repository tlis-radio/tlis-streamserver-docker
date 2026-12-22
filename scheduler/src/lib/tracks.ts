// Track edits shared by the REST routes and the MCP tools.
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { HttpError, canEdit, type User } from './auth';
import { cleanGenres, cleanPath, cleanTags, createFolder, parseTags } from './folders';
import { previewUrl } from './preview';
import { removeFile } from './library';

export type TrackRow = typeof schema.tracks.$inferSelect;
/** What a library file is: music, a jingle, or speech (podcast, talk show, news). */
export const TRACK_KINDS = ['song', 'jingle', 'recording'] as const;
export type TrackKind = (typeof TRACK_KINDS)[number];
export interface TrackPatch { title?: string; artist?: string | null; genres?: string[]; genre?: string | null; kind?: TrackKind; folder?: string; tags?: string[]; explicit?: boolean }

export const trackOut = (t: TrackRow) => ({ ...t, tags: parseTags(t.tags), genres: parseTags(t.genres), previewUrl: previewUrl(t.id) });

export function loadTrack(id: unknown): TrackRow {
  const t = db().select().from(schema.tracks).where(eq(schema.tracks.id, Number(id))).get();
  if (!t) throw new HttpError(404, 'Skladba neexistuje.');
  return t;
}

/** Title / artist / genre / kind / folder / tags / explicit; only fields that are given change. */
export function patchTrack(u: User, t: TrackRow, b: TrackPatch) {
  if (!canEdit(u, t.uploadedBy)) throw new HttpError(403, 'Nie je tvoja.');
  if (b.folder !== undefined && cleanPath(b.folder)) createFolder(u, b.folder);
  const row = db().update(schema.tracks).set({
    title: b.title?.trim() || t.title,
    artist: b.artist === undefined ? t.artist : b.artist?.trim() || null,
    // `genre` (one name) is still accepted from older MCP clients
    genres: b.genres !== undefined ? JSON.stringify(cleanGenres(b.genres)) : b.genre !== undefined ? JSON.stringify(cleanGenres(b.genre ?? '')) : t.genres,
    // only audio changes between song, jingle and recording: a picture or a video stays what it is
    kind: b.kind && TRACK_KINDS.includes(b.kind) && (TRACK_KINDS as readonly string[]).includes(t.kind) ? b.kind : t.kind,
    folder: b.folder === undefined ? t.folder : cleanPath(b.folder),
    explicit: b.explicit === undefined ? t.explicit : !!b.explicit,
    tags: b.tags === undefined ? t.tags : JSON.stringify(cleanTags(b.tags)),
  }).where(eq(schema.tracks.id, t.id)).returning().get();
  return trackOut(row);
}

export function deleteTrack(u: User, t: TrackRow) {
  if (!canEdit(u, t.uploadedBy)) throw new HttpError(403, 'Nie je tvoja.');
  db().delete(schema.tracks).where(eq(schema.tracks.id, t.id)).run();
  removeFile(t.file);
}
