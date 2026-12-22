// Teasers of one stream: GET ?stream=, POST creates one. See lib/teasers.ts.
import { route, requireUser } from '@/lib/auth';
import { streamOf } from '@/lib/streams';
import { listTeasers, saveTeaser, type TeaserInput } from '@/lib/teasers';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  return Response.json(listTeasers(streamOf(new URL(req.url).searchParams.get('stream'))));
});

export const POST = route(async (req) => {
  const u = await requireUser(req);
  return Response.json(saveTeaser(u, await req.json() as TeaserInput), { status: 201 });
});
