// Several tracks at once: { ids, folder?, genre?, kind?, addTags?, removeTags? } or { ids, delete: true }.
// Tracks the user may not edit are skipped and counted.
import { inArray } from 'drizzle-orm';
import { db, schema } from '@/db';
import { route, requireUser, canEdit } from '@/lib/auth';
import { cleanTags, parseTags } from '@/lib/folders';
import { patchTrack, deleteTrack } from '@/lib/tracks';

export const dynamic = 'force-dynamic';

export const POST = route(async (req) => {
  const u = await requireUser(req);
  const b = await req.json() as { ids: number[]; folder?: string; genre?: string | null; kind?: 'song' | 'jingle'; addTags?: string[]; removeTags?: string[]; delete?: boolean };
  const list = b.ids?.length ? db().select().from(schema.tracks).where(inArray(schema.tracks.id, b.ids.map(Number))).all() : [];
  let done = 0, skipped = 0;
  for (const t of list) {
    if (!canEdit(u, t.uploadedBy)) { skipped++; continue; }
    if (b.delete) { deleteTrack(u, t); done++; continue; }
    const rm = new Set(cleanTags(b.removeTags ?? []));
    const tags = b.addTags || b.removeTags ? [...parseTags(t.tags), ...cleanTags(b.addTags ?? [])].filter((x) => !rm.has(x)) : undefined;
    patchTrack(u, t, { folder: b.folder, genre: b.genre, kind: b.kind, tags });
    done++;
  }
  return Response.json({ done, skipped });
});
