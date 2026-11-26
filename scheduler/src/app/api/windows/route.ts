// Authorised broadcast windows (weekday + from/to). GET for everyone with access, PUT (the whole list) for admins.
import { route, requireUser, requireAdmin } from '@/lib/auth';
import { listWindows, setWindows, type WindowInput } from '@/lib/live';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => { await requireUser(req); return Response.json(listWindows()); });

export const PUT = route(async (req) => {
  await requireAdmin(req);
  return Response.json(setWindows((await req.json() as { windows: WindowInput[] }).windows ?? []));
});
