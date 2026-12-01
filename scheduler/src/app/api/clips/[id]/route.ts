// Strih: one clip project. PUT takes { name } and/or { doc }.
import { route, requireUser } from '@/lib/auth';
import { deleteClip, loadClip, saveClip, type ClipInput } from '@/lib/clips';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (req, { params }: Ctx) => {
  await requireUser(req);
  return Response.json(loadClip(Number((await params).id)));
});

export const PUT = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  const id = Number((await params).id);
  saveClip(u, id, await req.json() as ClipInput);
  const p = loadClip(id);
  return Response.json({ id: p.id, name: p.name, updatedAt: p.updatedAt, updatedByName: p.updatedByName });
});

export const DELETE = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  deleteClip(u, Number((await params).id));
  return new Response(null, { status: 204 });
});
