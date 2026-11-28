// What is on air right now (see lib/station.ts).
import { route, requireUser } from '@/lib/auth';
import { stationStatus } from '@/lib/station';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  return Response.json(await stationStatus());
});
