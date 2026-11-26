// POST: put a single file (library track or CMS episode) or a Live marker on the calendar. See lib/blocks.ts.
import { route, requireUser, HttpError } from '@/lib/auth';
import { createBlock, type BlockInput } from '@/lib/blocks';

export const dynamic = 'force-dynamic';

export const POST = route(async (req) => {
  const u = await requireUser(req);
  const b = await req.json() as BlockInput;
  if (b.kind !== 'single' && b.kind !== 'live') throw new HttpError(400, 'kind: single | live');
  return Response.json(await createBlock(u, b), { status: 201 });
});
