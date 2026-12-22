// Several tracks at once: { ids, folder?, kind?, addTags?, removeTags?, addGenres?, removeGenres?, explicit? } or { ids, delete: true }.
// Tracks the user may not edit are skipped and counted.
import { inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { route, requireUser, canEdit } from '@/lib/auth';
import { cleanGenres, cleanTags, parseTags } from '@/lib/folders';
import { patchTrack, deleteTrack, type TrackKind } from '@/lib/tracks';

export const dynamic = 'force-dynamic';

export const POST = route(async (req) => {
  const u = await requireUser(req);
  const b = await req.json() as { ids: number[]; folder?: string; kind?: TrackKind; addTags?: string[]; removeTags?: string[]; addGenres?: string[]; removeGenres?: string[]; explicit?: boolean; delete?: boolean };
  const list = b.ids?.length ? db().select().from(schema.tracks).where(inArray(schema.tracks.id, b.ids.map(Number))).all() : [];
  let done = 0, skipped = 0;
  for (const t of list) {
    if (!canEdit(u, t.uploadedBy)) { skipped++; continue; }
    if (b.delete) { deleteTrack(u, t); done++; continue; }
    const rm = new Set(cleanTags(b.removeTags ?? []));
    const tags = b.addTags || b.removeTags ? [...parseTags(t.tags), ...cleanTags(b.addTags ?? [])].filter((x) => !rm.has(x)) : undefined;
    const rmG = new Set(cleanGenres(b.removeGenres ?? []).map((x) => x.toLowerCase()));
    const genres = b.addGenres || b.removeGenres ? [...parseTags(t.genres), ...cleanGenres(b.addGenres ?? [])].filter((x) => !rmG.has(x.toLowerCase())) : undefined;
    patchTrack(u, t, { folder: b.folder, kind: b.kind, tags, genres, explicit: b.explicit });
    done++;
  }
  return Response.json({ done, skipped });
});
