import { route, requireUser } from '@/lib/auth';
import { listenerStats } from '@/lib/listeners';
import { webListenStats } from '@/lib/webListens';

export const dynamic = 'force-dynamic';

/** ?days=1|7|30. Full IPs only for roles with "view IPs", everyone else sees them masked. */
export const GET = route(async (req) => {
  const u = await requireUser(req);
  const days = Math.min(90, Math.max(1, Number(new URL(req.url).searchParams.get('days')) || 1));
  return Response.json({ ...listenerStats({ days, fullIps: u.viewIps }), web: webListenStats(days) });
});
