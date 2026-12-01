// Read-only window into the CMS (Directus) for the statistics screens folded in from tlis.sk/dashboard:
// GET /api/cms/items/<Collection>[/<id>]?<directus query> is passed on with the logged-in user's own CMS token,
// so Directus decides what they may see. GET /api/cms/files?<directus query> lists the CMS's files the same way
// (Strih offers them as media). Going through here avoids CORS and shows up in diagnostics (Web → CMS).
import { CMS_URL, HttpError, requireUser, route } from '@/lib/auth';
import { diagFetch } from '@/lib/diag';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ path: string[] }> };

export const GET = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  const { path } = await params;
  const files = path[0] === 'files' && path.length === 1;
  if (!files && (path[0] !== 'items' || path.length < 2 || path.length > 3)) throw new HttpError(404, 'Len /items/<kolekcia> a /files.');
  if (!u.token) throw new HttpError(400, 'S API kľúčom sa do CMS nedá. Prihlás sa v prehliadači.');
  const r = await diagFetch('cms', `${CMS_URL}/${path.map(encodeURIComponent).join('/')}${new URL(req.url).search}`, {
    headers: { Authorization: `Bearer ${u.token}` },
  });
  if (!r.ok && r.status !== 401) throw new HttpError(r.status === 403 ? 403 : 502, r.status === 403 ? `CMS: na „${path[1] ?? 'súbory'}“ nemáš právo.` : `CMS neodpovedá (${r.status}).`);
  return new Response(r.body, { status: r.status, headers: { 'Content-Type': r.headers.get('content-type') ?? 'application/json' } });
});
