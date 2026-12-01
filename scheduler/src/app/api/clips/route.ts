// Strih: the list of saved clip projects, and making a new one. The editor (served under /editor) calls these.
import { route, requireUser } from '@/lib/auth';
import { createClip, listClips, loadClip, type ClipInput } from '@/lib/clips';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  return Response.json(listClips());
});

export const POST = route(async (req) => {
  const u = await requireUser(req);
  return Response.json(loadClip(createClip(u, await req.json() as ClipInput)), { status: 201 });
});
