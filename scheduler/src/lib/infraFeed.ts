// Two feeds for Stav systému that reach outside this container, shared by the screen's API routes and the MCP tools:
// the live request log of both curator containers, and everything else Coolify runs on the host.
import { CONTAINER, recentLog, type LogEntry } from './diag';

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
export type HostResources = { configured: boolean; error: string | null; resources: Resource[] };
type Raw = { name?: string; type?: string; status?: string; fqdn?: string | null; uuid?: string; git_repository?: string | null; git_branch?: string | null; docker_registry_image_name?: string | null; image?: string | null; updated_at?: string | null };
const g = globalThis as unknown as { __tlisInfra?: { at: number; data: Promise<HostResources> } };

async function load(): Promise<HostResources> {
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

/** What Coolify manages on the host (cached a minute). Needs COOLIFY_API_URL and COOLIFY_API_TOKEN; the token stays here. */
export function hostResources(): Promise<HostResources> {
  if (!g.__tlisInfra || Date.now() - g.__tlisInfra.at > 60_000) g.__tlisInfra = { at: Date.now(), data: load() };
  return g.__tlisInfra.data;
}
