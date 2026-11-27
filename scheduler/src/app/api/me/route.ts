import { route, userFromRequest, HttpError, CMS_URL } from '@/lib/auth';
import { streamsFor } from '@/lib/streams';

export const dynamic = 'force-dynamic';

/** Who am I + what may I do. 200 even when the role isn't allowed, so the UI can say so. */
export const GET = route(async (req) => {
  const u = await userFromRequest(req);
  if (!u) throw new HttpError(401, 'Neprihlásený.');
  const { token: _t, ...rest } = u;
  return Response.json({ ...rest, streams: streamsFor(u), cmsUrl: CMS_URL });
});
