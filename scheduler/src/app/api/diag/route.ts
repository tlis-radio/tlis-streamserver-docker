// Stav systému (the Web role's home, open to everyone with access). Containers alive, traffic per link, busiest users, the problem log.
import { route, requireUser } from '@/lib/auth';
import { diagReport } from '@/lib/diag';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  return Response.json(diagReport());
});
