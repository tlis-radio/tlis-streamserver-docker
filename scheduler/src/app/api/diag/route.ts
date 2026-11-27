// Admin: Nastavenia › Diagnostika. Containers alive, traffic per link, busiest users, the problem log.
import { route, requireAdmin } from '@/lib/auth';
import { diagReport } from '@/lib/diag';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireAdmin(req);
  return Response.json(diagReport());
});
