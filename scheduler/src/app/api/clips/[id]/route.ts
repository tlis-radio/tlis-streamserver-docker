// Strih: one clip project.
//   GET              the project
//   GET ?since=N     204 while the project is still version N (its updatedAt), else the newer project: the open
//                    editor asks this every second or two, so changes by an agent or someone else show up live
//   PUT              { name } and/or { doc } and/or { folder }, with { base: N } = the version the change was made
//                    from (409 when the project changed in between); answers the new version
import { route, requireUser } from '@/lib/auth';
import { clipVersion, deleteClip, loadClip, saveClip, type ClipInput } from '@/lib/clips';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (req, { params }: Ctx) => {
  await requireUser(req);
  const id = Number((await params).id);
  const since = new URL(req.url).searchParams.get('since');
  if (since !== null && clipVersion(id).updatedAt <= Number(since)) return new Response(null, { status: 204 });
  return Response.json(loadClip(id));
});

export const PUT = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  const id = Number((await params).id);
  saveClip(u, id, await req.json() as ClipInput);
  const p = clipVersion(id);
  return Response.json({ id, updatedAt: p.updatedAt, updatedByName: p.updatedByName });
});

export const DELETE = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  deleteClip(u, Number((await params).id));
  return new Response(null, { status: 204 });
});
