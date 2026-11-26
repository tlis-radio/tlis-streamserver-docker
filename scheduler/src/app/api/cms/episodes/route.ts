// CMS episodes to pick from (newest first, ?q= searches). Read with the user's own CMS login.
import { route, requireUser } from '@/lib/auth';
import { searchEpisodes } from '@/lib/cms';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  const u = await requireUser(req);
  return Response.json(await searchEpisodes(u, new URL(req.url).searchParams.get('q') ?? ''));
});
