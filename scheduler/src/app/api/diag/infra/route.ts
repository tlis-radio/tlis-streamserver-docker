// Everything else that runs on the host, for the map on Stav systému: the resources Coolify manages there.
// Optional: needs COOLIFY_API_URL and COOLIFY_API_TOKEN (a read-only token) in the web container's environment.
// Without them the map shows only the hardcoded TLIS services. The token never leaves the server.
import { requireUser, route } from '@/lib/auth';

export const dynamic = 'force-dynamic';

type Resource = { name: string; kind: string; status: string; url: string | null };
type Raw = { name?: string; type?: string; status?: string; fqdn?: string | null };
const g = globalThis as unknown as { __tlisInfra?: { at: number; data: Promise<{ configured: boolean; error: string | null; resources: Resource[] }> } };

async function load() {
  const url = process.env.COOLIFY_API_URL?.replace(/\/$/, ''), token = process.env.COOLIFY_API_TOKEN;
  if (!url || !token) return { configured: false, error: null, resources: [] };
  try {
    const r = await fetch(`${url}/api/v1/resources`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(5000), cache: 'no-store' });
    if (!r.ok) return { configured: true, error: `Coolify odpovedal ${r.status}.`, resources: [] };
    const list = await r.json() as Raw[];
    return {
      configured: true, error: null,
      resources: (Array.isArray(list) ? list : []).map((x) => ({
        name: String(x.name ?? '?'), kind: String(x.type ?? 'resource'), status: String(x.status ?? 'unknown'),
        url: x.fqdn ? String(x.fqdn).split(',')[0] : null,
      })),
    };
  } catch (e) {
    return { configured: true, error: (e as Error).message, resources: [] };
  }
}

export const GET = route(async (req) => {
  await requireUser(req);
  if (!g.__tlisInfra || Date.now() - g.__tlisInfra.at > 60_000) g.__tlisInfra = { at: Date.now(), data: load() };
  return Response.json(await g.__tlisInfra.data);
});
