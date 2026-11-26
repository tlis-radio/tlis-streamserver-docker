// Library folders: GET list (with counts), POST {path} create, PATCH {from, to} rename/move, DELETE ?path= (empty only).
import { route, requireUser } from '@/lib/auth';
import { listFolders, createFolder, renameFolder, deleteFolder } from '@/lib/folders';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => { await requireUser(req); return Response.json(listFolders()); });

export const POST = route(async (req) => {
  const u = await requireUser(req);
  const { path } = await req.json() as { path: string };
  return Response.json({ path: createFolder(u, path) }, { status: 201 });
});

export const PATCH = route(async (req) => {
  const u = await requireUser(req);
  const { from, to } = await req.json() as { from: string; to: string };
  return Response.json({ path: renameFolder(u, from, to) });
});

export const DELETE = route(async (req) => {
  const u = await requireUser(req);
  deleteFolder(u, new URL(req.url).searchParams.get('path'));
  return new Response(null, { status: 204 });
});
