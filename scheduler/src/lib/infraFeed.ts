// Two feeds for Stav systému that reach outside this container, shared by the screen's API routes and the MCP tools:
// the live request log of both curator containers, and everything else Coolify runs on the host.
import { CONTAINER, recentLog, type LogEntry } from './diag';
import { analytics, type Analytics } from './umami';

const PLAYOUT_URL = process.env.PLAYOUT_URL ?? 'http://scheduler-playout:3000';

/** Recent requests of this container and of the playout container (asked over the internal network), oldest first. */
export async function requestLog(since = 0): Promise<LogEntry[]> {
  let other: LogEntry[] = [];
  if (CONTAINER === 'web' && process.env.SCHEDULER_TOKEN) {
    try {
      const r = await fetch(`${PLAYOUT_URL}/api/liquidsoap/log?since=${since}`, {
        headers: { Authorization: `Bearer ${process.env.SCHEDULER_TOKEN}` }, signal: AbortSignal.timeout(1500), cache: 'no-store',
      });
      if (r.ok) other = await r.json() as LogEntry[];
    } catch { /* playout not reachable: show our own half */ }
  }
  return [...recentLog(since), ...other].sort((a, b) => a.at - b.at);
}

export type Resource = { name: string; kind: string; status: string; url: string | null; uuid: string | null; source: string | null; updatedAt: string | null };
/**
 * What the backup tool's own log says about its last run. `okAt` = when the last copy finished without an error (null
 * when the log has no such line, or carries no dates); `problem` = an error line that came after it.
 */
/** `unknown` = the log could not be read at all (so nothing can be said, good or bad). */
export type Backup = { okAt: number | null; ok: boolean; problem: string | null; note: string | null; unknown?: boolean };
export type HostResources = { configured: boolean; error: string | null; resources: Resource[]; backup?: Backup | null; /** visitors of tlis.sk, from Umami (lib/umami.ts) */ analytics?: Analytics };

/**
 * The backup tool has no API: its log is the only place that says whether a backup happened. Coolify hands the log
 * out (GET /applications/<uuid>/logs); we look for the line rsync prints when it finished cleanly and for errors.
 * Best effort: when Coolify does not let this token read logs, or the lines carry no time, the map says so.
 */
async function lastBackup(url: string, token: string, uuid: string): Promise<Backup> {
  try {
    const r = await fetch(`${url}/api/v1/applications/${uuid}/logs?lines=400`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(5000), cache: 'no-store' });
    if (!r.ok) return { okAt: null, ok: false, problem: null, unknown: true, note: `Coolify nedal kurátorovi log zálohovania (HTTP ${r.status}): jeho API token na to nemá právo.` };
    const body = await r.json() as { logs?: unknown };
    const lines = String(typeof body.logs === 'string' ? body.logs : '').split('\n');
    const stamp = (line: string) => { const m = /(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?Z?)/.exec(line); const t = m ? Date.parse(m[1].replace(' ', 'T')) : NaN; return Number.isFinite(t) ? t : null; };
    let okLine = -1, problem: string | null = null;
    lines.forEach((l, i) => { if (/rsync without error/i.test(l)) okLine = i; });
    for (let i = Math.max(0, okLine); i < lines.length; i++) if (/\[ERROR\]/.test(lines[i])) problem = lines[i].replace(/^.*\[ERROR\]\s*/, '').trim().slice(0, 200);
    if (okLine < 0) return { okAt: null, ok: false, problem, note: 'V logu zálohovania nie je žiadna dokončená záloha.' };
    const okAt = stamp(lines[okLine]);
    return { okAt, ok: true, problem, note: okAt ? null : 'Log zálohovania neuvádza čas, vieme len, že posledný beh skončil bez chyby.' };
  } catch (e) {
    return { okAt: null, ok: false, problem: null, unknown: true, note: `Log zálohovania sa nepodarilo prečítať: ${(e as Error).message}` };
  }
}
type Raw = { name?: string; type?: string; status?: string; fqdn?: string | null; uuid?: string; git_repository?: string | null; git_branch?: string | null; docker_registry_image_name?: string | null; image?: string | null; updated_at?: string | null };
const g = globalThis as unknown as { __tlisInfra?: { at: number; data: Promise<HostResources> } };

async function load(): Promise<HostResources> {
  const url = process.env.COOLIFY_API_URL?.replace(/\/$/, ''), token = process.env.COOLIFY_API_TOKEN;
  if (!url || !token) return { configured: false, error: null, resources: [] };
  try {
    const r = await fetch(`${url}/api/v1/resources`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(5000), cache: 'no-store' });
    if (!r.ok) return { configured: true, error: `Coolify odpovedal ${r.status}.`, resources: [] };
    const list = await r.json() as Raw[];
    const tool = (Array.isArray(list) ? list : []).find((x) => String(x.name).toLowerCase() === 'tlis-backup-tool');
    return {
      configured: true, error: null,
      backup: tool?.uuid ? await lastBackup(url, token, tool.uuid) : null,
      resources: (Array.isArray(list) ? list : []).map((x) => ({
        name: String(x.name ?? '?'), kind: String(x.type ?? 'resource'), status: String(x.status ?? 'unknown'),
        url: x.fqdn ? String(x.fqdn).split(',')[0] : null, uuid: x.uuid ?? null,
        // where it is built from: the git repository and branch, or the image
        source: x.git_repository ? `${x.git_repository}${x.git_branch ? ` @ ${x.git_branch}` : ''}` : x.docker_registry_image_name ?? x.image ?? null,
        updatedAt: x.updated_at ?? null,
      })),
    };
  } catch (e) {
    return { configured: true, error: (e as Error).message, resources: [] };
  }
}

/** What Coolify manages on the host, and the visitors of tlis.sk from Umami (cached a minute). The tokens and passwords stay here. */
export function hostResources(): Promise<HostResources> {
  if (!g.__tlisInfra || Date.now() - g.__tlisInfra.at > 60_000) g.__tlisInfra = { at: Date.now(), data: Promise.all([load(), analytics()]).then(([h, a]) => ({ ...h, analytics: a })) };
  return g.__tlisInfra.data;
}
