import { route, requireUser } from '@/lib/auth';
import { loadTrack, patchTrack, deleteTrack, type TrackPatch } from '@/lib/tracks';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

/** Edit title / artist / genre / kind / folder / tags. */
export const PATCH = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  return Response.json(patchTrack(u, loadTrack((await params).id), await req.json() as TrackPatch));
});

export const DELETE = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  deleteTrack(u, loadTrack((await params).id));
  return new Response(null, { status: 204 });
});
