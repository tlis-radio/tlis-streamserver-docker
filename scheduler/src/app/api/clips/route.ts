// Strih: the list of saved clip projects, making a new one, and folders. The editor (served under /editor) calls these.
//   GET              the list
//   GET ?stamp=1     { stamp }: changes whenever any project changes, so the open list knows when to load again
//   POST             a new project { name, doc, folder }, or a copy of one { duplicate: id, name?, folder? }
//   PATCH            { ids, folder } moves projects into a folder; { rename: { from, to } } renames a folder
import { route, requireUser, HttpError } from '@/lib/auth';
import { clipsStamp, createClip, duplicateClip, listClips, loadClip, moveClips, renameClipFolder, type ClipInput } from '@/lib/clips';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  if (new URL(req.url).searchParams.has('stamp')) return Response.json({ stamp: clipsStamp() });
  return Response.json(listClips());
});

export const POST = route(async (req) => {
  const u = await requireUser(req);
  const b = await req.json() as ClipInput & { duplicate?: unknown };
  const id = b.duplicate !== undefined ? duplicateClip(u, Number(b.duplicate), b.name, b.folder) : createClip(u, b);
  return Response.json(loadClip(id), { status: 201 });
});

export const PATCH = route(async (req) => {
  const u = await requireUser(req);
  const b = await req.json() as { ids?: unknown[]; folder?: unknown; rename?: { from?: unknown; to?: unknown } };
  if (b.rename) return Response.json({ changed: renameClipFolder(u, b.rename.from, b.rename.to) });
  if (Array.isArray(b.ids)) return Response.json({ changed: moveClips(u, b.ids, b.folder) });
  throw new HttpError(400, 'Čo s projektmi?');
});
