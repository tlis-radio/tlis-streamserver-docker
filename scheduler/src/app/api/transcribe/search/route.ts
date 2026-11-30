// Full-text search in every transcript: GET ?q=words[&episode=id][&limit=n] → matching sentences with their times.
import { route, requireUser } from '@/lib/auth';
import { searchSentences } from '@/lib/transcribe';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  const p = new URL(req.url).searchParams;
  return Response.json(searchSentences(p.get('q') ?? '', { episodeId: p.get('episode') ?? undefined, limit: Number(p.get('limit')) || 50 }));
});
