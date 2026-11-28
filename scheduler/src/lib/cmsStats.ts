// The website statistics (shows, episodes, listens, web listeners, shares, live on the web) for agents.
//
// In the browser these screens read the CMS with the logged-in user's own token. An API key has no CMS token, so the
// server reads with a service token instead: CMS_STATS_TOKEN, a static token of a read-only Directus user. Without it
// the CMS tools answer with a clear error and everything else keeps working.
// The numbers come from the very same code as the screens (ui/cms/service.ts, metrics.ts, stats.ts).
import { CMS_URL, HttpError } from './auth';
import { diagFetch } from './diag';
import { DashboardService } from '@/ui/cms/service';
import { itemsPath, type Read, type RestClient } from '@/ui/cms/sdk';
import { showStatsWith, type Bulk } from '@/ui/cms/stats';

const client: RestClient = {
  async request<T>(read: Read): Promise<T> {
    const r = await diagFetch('cms', `${CMS_URL}${itemsPath(read)}`, { headers: { Authorization: `Bearer ${process.env.CMS_STATS_TOKEN}` } });
    if (!r.ok) throw new Error(`CMS ${read.collection}: HTTP ${r.status}`);
    return (await r.json()).data as T;
  },
};

/** The statistics service on a server-side CMS reader; throws when no service token is configured. */
export function cmsService() {
  if (!process.env.CMS_STATS_TOKEN) throw new HttpError(400, 'CMS statistics are not available to agents yet: the curator has no CMS_STATS_TOKEN (a read-only Directus token) configured.');
  return new DashboardService(client);
}

// every listening session is a big download: keep it five minutes, like the screens do
const KEEP = 5 * 60_000;
const g = globalThis as unknown as { __tlisCmsBulk?: { at: number; data: Promise<Bulk> } };

export async function cmsBulk(): Promise<Bulk> {
  const s = cmsService();
  if (!g.__tlisCmsBulk || Date.now() - g.__tlisCmsBulk.at > KEEP) {
    const data = s.getAllDashboardDataWithProgress(() => {});
    g.__tlisCmsBulk = { at: Date.now(), data };
    data.then((d) => { if (!d.shows.length && g.__tlisCmsBulk?.data === data) g.__tlisCmsBulk = undefined; });
  }
  const d = await g.__tlisCmsBulk.data;
  if (!d.shows.length) throw new HttpError(502, 'The CMS returned nothing (unreachable, or the service token may not read Shows).');
  return d;
}

export const PERIODS = ['7d', '1m', '3m', '6m', '12m', 'all'] as const;
export const periodOf = (v: unknown) => ((PERIODS as readonly string[]).includes(String(v)) ? String(v) : 'all');

export const perShow = async (period: string) => showStatsWith(cmsService(), await cmsBulk(), period);
