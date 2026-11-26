// Proxies the CMS (Directus) login so the browser gets a token without CORS issues (same as Radio Ralley).
import { CMS_URL } from '@/lib/auth';

export async function POST(req: Request) {
  const { email, password } = await req.json();
  const r = await fetch(`${CMS_URL}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, mode: 'json' }),
  });
  if (!r.ok) return Response.json({ error: 'Nesprávny e-mail alebo heslo.' }, { status: 401 });
  const { data } = await r.json();
  return Response.json({ access_token: data.access_token, refresh_token: data.refresh_token });
}
