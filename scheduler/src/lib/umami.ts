// Visitors of tlis.sk, read from the Umami that counts them (analytics.webenta.sk), for the map on Stav systému.
//
// A self-hosted Umami has no API keys: one logs in with a user name and a password (POST /api/auth/login) and gets a
// token for the next calls. So this needs a user of its own there, with view-only access to the tlis.sk website:
//   UMAMI_USER, UMAMI_PASSWORD   that user (without them nothing is read and the map says so)
//   UMAMI_URL                    default https://analytics.webenta.sk
//   UMAMI_WEBSITE                the website's id in Umami, or a part of its name or domain (default "tlis")
// The password and the token never leave this container.

export type Analytics = {
  configured: boolean; error: string | null; website: string | null;
  /** people on the site right now (Umami: seen in the last five minutes) */
  active: number | null;
  /** the last 24 hours */
  day: { visitors: number; visits: number; pageviews: number } | null;
  at: number;
};

const URL_ = (process.env.UMAMI_URL ?? 'https://analytics.webenta.sk').replace(/\/$/, '');
const g = globalThis as unknown as { __tlisUmami?: { token?: string; site?: { id: string; name: string } } };
const mem = () => (g.__tlisUmami ??= {});

class Refused extends Error {}

async function login(): Promise<string> {
  const r = await fetch(`${URL_}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, signal: AbortSignal.timeout(5000), cache: 'no-store',
    body: JSON.stringify({ username: process.env.UMAMI_USER, password: process.env.UMAMI_PASSWORD }),
  });
  if (!r.ok) throw new Error(r.status === 401 ? 'Umami neprijal meno a heslo (UMAMI_USER, UMAMI_PASSWORD).' : `Prihlásenie do Umami zlyhalo (HTTP ${r.status}).`);
  const token = (await r.json() as { token?: string }).token;
  if (!token) throw new Error('Umami po prihlásení nevrátil token.');
  return token;
}

/** `body` makes it a POST: Umami's reports (funnel, retention, journey) are questions sent as JSON, they change nothing. */
async function get<R>(path: string, body?: unknown): Promise<R> {
  const m = mem();
  m.token ??= await login();
  const r = await fetch(`${URL_}${path}`, {
    method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body),
    headers: { Authorization: `Bearer ${m.token}`, Accept: 'application/json', ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    signal: AbortSignal.timeout(body === undefined ? 5000 : 15_000), cache: 'no-store',
  });
  if (r.status === 401) { m.token = undefined; throw new Refused(); }
  if (!r.ok) throw new Error(`Umami odpovedal ${r.status} na ${path.split('?')[0]}.`);
  return await r.json() as R;
}
/** The token expires or is thrown away when Umami restarts: one fresh login, then the same call again. */
export const read = <R>(path: string, body?: unknown): Promise<R> => get<R>(path, body).catch((e) => { if (e instanceof Refused) return get<R>(path, body); throw e; });
export const umamiConfigured = () => !!process.env.UMAMI_USER && !!process.env.UMAMI_PASSWORD;

type Site = { id: string; name?: string | null; domain?: string | null };
export async function site(): Promise<{ id: string; name: string }> {
  const m = mem();
  if (m.site) return m.site;
  const want = (process.env.UMAMI_WEBSITE ?? 'tlis').trim().toLowerCase();
  // an id needs no search (and a view-only user may not be allowed to list)
  if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(want)) return m.site = { id: want, name: 'tlis.sk' };
  // websites of the user and of the teams the user is in; older versions answer with a plain list, newer with { data }
  const lists = await Promise.all(['/api/websites?pageSize=200', '/api/websites?pageSize=200&includeTeams=true'].map((p) => read<Site[] | { data?: Site[] }>(p).catch(() => [] as Site[])));
  const all = lists.flatMap((x) => (Array.isArray(x) ? x : x.data ?? []));
  const hit = all.find((s) => `${s.domain ?? ''} ${s.name ?? ''}`.toLowerCase().includes(want));
  if (!hit) throw new Error(all.length ? `V Umami nie je stránka, ktorá sa volá ako „${want}“ (UMAMI_WEBSITE).` : 'Používateľ v Umami nevidí žiadnu stránku: treba mu dať prístup k tlis.sk.');
  return m.site = { id: hit.id, name: hit.domain || hit.name || 'tlis.sk' };
}

// Umami 2 wraps the numbers ({ value, prev }), Umami 3 gives them plain; "active" was { x } and is { visitors } now
const num = (v: unknown): number => Number(v && typeof v === 'object' ? (v as { value?: unknown }).value : v) || 0;

export async function analytics(): Promise<Analytics> {
  const at = Date.now();
  if (!process.env.UMAMI_USER || !process.env.UMAMI_PASSWORD) return { configured: false, error: null, website: null, active: null, day: null, at };
  try {
    const s = await site();
    const [active, stats] = await Promise.all([
      read<{ x?: unknown; visitors?: unknown }>(`/api/websites/${s.id}/active`),
      read<{ visitors?: unknown; visits?: unknown; pageviews?: unknown }>(`/api/websites/${s.id}/stats?startAt=${at - 86_400_000}&endAt=${at}`),
    ]);
    return { configured: true, error: null, website: s.name, active: num(active.visitors ?? active.x), day: { visitors: num(stats.visitors), visits: num(stats.visits), pageviews: num(stats.pageviews) }, at };
  } catch (e) {
    mem().site = undefined; // a wrong guess must not stick
    return { configured: true, error: e instanceof Refused ? 'Umami odmietol prihlásenie.' : (e as Error).message, website: null, active: null, day: null, at };
  }
}
