import { route, requireUser, HttpError } from '@/lib/auth';
import { setOverride } from '@/lib/listeners';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

/** Manual verdict: { override: 'human' | 'bot' | null }. Needs "manage all". */
export const PATCH = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  if (!u.manageAll) throw new HttpError(403, 'Len pre správcov.');
  const { override } = await req.json() as { override: 'human' | 'bot' | null };
  setOverride(Number((await params).id), override === 'human' || override === 'bot' ? override : null);
  return new Response(null, { status: 204 });
});
