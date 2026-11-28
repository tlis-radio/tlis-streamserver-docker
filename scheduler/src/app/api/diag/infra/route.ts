// Everything else that runs on the host, for the map on Stav systému (see lib/infraFeed.ts).
import { requireUser, route } from '@/lib/auth';
import { hostResources } from '@/lib/infraFeed';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  return Response.json(await hostResources());
});
