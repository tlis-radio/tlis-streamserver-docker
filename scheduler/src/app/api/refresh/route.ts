import { diagFetch, withDiag } from '@/lib/diag';
import { CMS_URL } from '@/lib/auth';

async function post(req: Request) {
  const { refresh_token } = await req.json();
  const r = await diagFetch('cms', `${CMS_URL}/auth/refresh`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token, mode: 'json' }),
  });
  if (!r.ok) return Response.json({ error: 'expired' }, { status: 401 });
  const { data } = await r.json();
  return Response.json({ access_token: data.access_token, refresh_token: data.refresh_token });
}

export const POST = withDiag(post);
