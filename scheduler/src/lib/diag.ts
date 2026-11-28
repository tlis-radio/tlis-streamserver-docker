// Diagnostics (Nastavenia › Diagnostika): who talks to whom, how often, how fast, and only the failures.
//
// Both curator containers (playout, web) run this. Each counts its own traffic in memory and writes it to SQLite every
// FLUSH_MS, so the playout path never waits for a diagnostics write. Links:
//   incoming  liquidsoap (→ playout) · ui (curator in the browser → web) · website (tlis.sk now playing → web) · agent (MCP / API key → web)
//   outgoing  icecast (web → Icecast) · cms (web → Directus)
// A "problem" is a 5xx, any failed liquidsoap call, a failed outgoing call, or a mountpoint without a source. Repeats of
// the same problem within an hour bump one row instead of adding new ones.
import { AsyncLocalStorage } from 'node:async_hooks';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { db, schema } from '@/db';

export type Link = 'liquidsoap' | 'ui' | 'website' | 'agent' | 'icecast' | 'cms';
export const CONTAINER = process.env.SCHEDULER_ROLE ?? 'all';

const FLUSH_MS = 15_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const KEEP_MS = 30 * DAY;

type Agg = { hour: number; link: Link; endpoint: string; user: string; count: number; errors: number; totalMs: number; maxMs: number };
type Prob = { link: Link; message: string; detail: string | null; count: number; firstAt: number; lastAt: number };
type Ctx = { path: string; method: string; user: string; agent: boolean; error?: string; detail?: string };

// on globalThis so `next dev` reloads don't start a second timer or lose counts
/** One request as it happened, for the live log on Stav systému. `out` = a call this container made (to Icecast or the CMS). */
export type LogEntry = { seq: number; at: number; container: string; link: Link; out: boolean; request: string; status: number; ms: number; user: string };
const LOG_KEEP = 400;
type State = { traffic: Map<string, Agg>; problems: Map<string, Prob>; lastCall: Partial<Record<Link, number>>; timer?: NodeJS.Timeout; log?: LogEntry[]; seq?: number };
const g = globalThis as unknown as { __tlisDiag?: State };
const st: State = (g.__tlisDiag ??= { traffic: new Map(), problems: new Map(), lastCall: {} });
const als = new AsyncLocalStorage<Ctx>();

/** /api/tracks/123/audio → /api/tracks/:id/audio (ids, dated file names and long tokens collapse; status-json.xsl stays). */
export const endpointOf = (pathname: string) =>
  pathname.split('/').map((s) => (/^\d+$/.test(s) || s.length > 32 || (/\d/.test(s) && /\.\w{2,4}$/.test(s)) ? ':id' : s)).join('/');

function count(link: Link, endpoint: string, user: string, ms: number, failed: boolean, now = Date.now()) {
  const hour = now - (now % HOUR);
  const key = `${hour}|${link}|${endpoint}|${user}`;
  const a = st.traffic.get(key) ?? { hour, link, endpoint, user, count: 0, errors: 0, totalMs: 0, maxMs: 0 };
  a.count++;
  if (failed) a.errors++;
  a.totalMs += ms;
  a.maxMs = Math.max(a.maxMs, ms);
  st.traffic.set(key, a);
  st.lastCall[link] = now;
}

/** Remembers the last LOG_KEEP requests in memory only: nothing is written anywhere, a restart forgets them. */
function logRequest(link: Link, out: boolean, request: string, status: number, ms: number, user: string) {
  const log = (st.log ??= []);
  st.seq = (st.seq ?? 0) + 1;
  log.push({ seq: st.seq, at: Date.now(), container: CONTAINER, link, out, request, status, ms, user });
  if (log.length > LOG_KEEP) log.splice(0, log.length - LOG_KEEP);
}
/** This container's recent requests, oldest first. */
export const recentLog = (since = 0) => (st.log ?? []).filter((e) => e.at > since);

/** Records a failure. Cheap: kept in memory until the next flush. */
export function problem(link: Link, message: string, detail?: string | null, now = Date.now()) {
  const key = `${link}|${message}`;
  const p = st.problems.get(key);
  if (p) { p.count++; p.lastAt = now; if (detail) p.detail = detail; }
  else st.problems.set(key, { link, message: message.slice(0, 300), detail: detail?.slice(0, 2000) ?? null, count: 1, firstAt: now, lastAt: now });
}

const linkOf = (c: Ctx): Link =>
  c.path.startsWith('/api/liquidsoap/') ? 'liquidsoap' : c.path.startsWith('/api/public/') ? 'website' : c.path === '/api/mcp' || c.agent ? 'agent' : 'ui';

/** Called by auth once it knows who is calling, so traffic is counted per user. */
export function noteUser(name: string, viaApiKey: boolean) {
  const c = als.getStore();
  if (c) { c.user = name; c.agent ||= viaApiKey; }
}

/** Called by route() when a handler throws, so the problem log has the message instead of just "HTTP 500". */
export function noteError(message: string, detail?: string) {
  const c = als.getStore();
  if (c) { c.error = message; c.detail = detail; }
}

/** Wraps a route handler: times and counts the request, logs it as a problem when it failed. Never throws itself. */
export function withDiag<A extends unknown[]>(fn: (req: Request, ...a: A) => Promise<Response>) {
  return (req: Request, ...a: A): Promise<Response> => {
    const url = new URL(req.url);
    const ctx: Ctx = { path: url.pathname, method: req.method, user: '', agent: false };
    return als.run(ctx, async () => {
      const t0 = performance.now();
      let status = 500;
      try {
        const res = await fn(req, ...a);
        status = res.status;
        return res;
      } finally {
        try {
          const link = linkOf(ctx);
          const endpoint = `${req.method} ${endpointOf(url.pathname)}`;
          const failed = status >= 500 || (link === 'liquidsoap' && status >= 400);
          const ms = Math.round(performance.now() - t0);
          count(link, endpoint, ctx.user, ms, failed);
          logRequest(link, false, `${req.method} ${url.pathname}${link === 'liquidsoap' ? url.search : ''}`, status, ms, ctx.user);
          if (failed) problem(link, `${endpoint} → HTTP ${status}${ctx.error ? `: ${ctx.error}` : ''}`, ctx.detail);
        } catch { /* diagnostics must never break a request */ }
      }
    });
  };
}

/** fetch() to Icecast or the CMS, counted. 4xx is the caller's business (expired token, mount not live); 5xx and network errors are problems. */
export async function diagFetch(link: 'icecast' | 'cms', url: string, init?: RequestInit): Promise<Response> {
  const endpoint = `${init?.method ?? 'GET'} ${endpointOf(new URL(url).pathname)}`;
  const user = als.getStore()?.user ?? '';
  const t0 = performance.now();
  try {
    const r = await fetch(url, init);
    const ms = Math.round(performance.now() - t0);
    count(link, endpoint, user, ms, r.status >= 500);
    logRequest(link, true, `${init?.method ?? 'GET'} ${new URL(url).pathname}`, r.status, ms, user);
    if (r.status >= 500) problem(link, `${endpoint} → HTTP ${r.status}`);
    return r;
  } catch (e) {
    const err = e as Error & { cause?: { code?: string; message?: string } };
    const why = err.cause?.code ?? err.cause?.message ?? err.message;
    const ms = Math.round(performance.now() - t0);
    count(link, endpoint, user, ms, true);
    logRequest(link, true, `${init?.method ?? 'GET'} ${new URL(url).pathname} (${why})`, 0, ms, user);
    problem(link, `${endpoint}: ${why}`, err.stack);
    throw e;
  }
}

// ---------- flush + heartbeat (both containers) ----------

let cpu = process.cpuUsage();
let cpuAt = performance.now();
const lag = monitorEventLoopDelay({ resolution: 20 });

function flush(now = Date.now()) {
  const traffic = [...st.traffic.values()];
  const problems = [...st.problems.values()];
  st.traffic.clear();
  st.problems.clear();
  const d = db();
  const t = schema.diagTraffic;
  const p = schema.diagProblems;

  const used = process.cpuUsage(cpu);
  const wall = performance.now() - cpuAt;
  cpu = process.cpuUsage();
  cpuAt = performance.now();
  const beat = {
    lastSeen: now,
    rssMb: Math.round(process.memoryUsage().rss / 1048576),
    cpuPct: wall > 0 ? Math.round(((used.user + used.system) / 1000 / wall) * 100) : 0,
    lagMs: Math.round(lag.percentile(99) / 1e6),
    lastCall: JSON.stringify(st.lastCall),
  };
  lag.reset();

  d.transaction((tx) => {
    for (const a of traffic) {
      tx.insert(t).values({ ...a, container: CONTAINER })
        .onConflictDoUpdate({
          target: [t.hour, t.container, t.link, t.endpoint, t.user],
          set: { count: sql`${t.count} + ${a.count}`, errors: sql`${t.errors} + ${a.errors}`, totalMs: sql`${t.totalMs} + ${a.totalMs}`, maxMs: sql`max(${t.maxMs}, ${a.maxMs})` },
        }).run();
    }
    for (const x of problems) {
      const open = tx.select({ id: p.id }).from(p)
        .where(and(eq(p.container, CONTAINER), eq(p.link, x.link), eq(p.message, x.message), gte(p.lastAt, x.firstAt - HOUR)))
        .orderBy(desc(p.lastAt)).get();
      if (open) tx.update(p).set({ count: sql`${p.count} + ${x.count}`, lastAt: x.lastAt, ...(x.detail && { detail: x.detail }) }).where(eq(p.id, open.id)).run();
      else tx.insert(p).values({ ...x, container: CONTAINER }).run();
    }
    tx.insert(schema.diagHeartbeats).values({ container: CONTAINER, startedAt: Date.now() - Math.round(process.uptime() * 1000), ...beat })
      .onConflictDoUpdate({ target: schema.diagHeartbeats.container, set: { ...beat, startedAt: Date.now() - Math.round(process.uptime() * 1000) } }).run();
    if (CONTAINER !== 'playout' && now % HOUR < FLUSH_MS) { // once an hour, outside the playout container
      tx.delete(t).where(lt(t.hour, now - KEEP_MS)).run();
      tx.delete(p).where(lt(p.lastAt, now - KEEP_MS)).run();
    }
  });
}

/** Started from instrumentation.ts in every container. */
export function startDiag() {
  if (st.timer) return;
  lag.enable();
  // keep "last seen" per link across restarts
  try {
    const prev = db().select().from(schema.diagHeartbeats).where(eq(schema.diagHeartbeats.container, CONTAINER)).get();
    if (prev) st.lastCall = { ...(JSON.parse(prev.lastCall) as Partial<Record<Link, number>>), ...st.lastCall };
  } catch { /* first start */ }
  const tick = () => { try { flush(); } catch (e) { console.error('[diag] flush failed', e); } };
  st.timer = setInterval(tick, FLUSH_MS);
  st.timer.unref();
}

// ---------- read side (Diagnostika screen) ----------

const LINKS: { link: Link; from: string; to: string; quietAfter?: number }[] = [
  { link: 'liquidsoap', from: 'Liquidsoap', to: 'Kurátor playout', quietAfter: 60_000 }, // it asks /cue every 2 s
  { link: 'icecast', from: 'Kurátor', to: 'Icecast', quietAfter: 3 * 60_000 }, // listener poller every 30 s
  { link: 'ui', from: 'Prehliadač', to: 'Kurátor' },
  { link: 'website', from: 'Web tlis.sk', to: 'Kurátor' },
  { link: 'agent', from: 'Agenti (MCP, API kľúč)', to: 'Kurátor' },
  { link: 'cms', from: 'Kurátor', to: 'CMS (Directus)' },
];

export function diagReport(now = Date.now()) {
  const d = db();
  const t = schema.diagTraffic;
  const since7 = now - 7 * DAY;
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const expected = CONTAINER === 'all' ? ['all'] : ['playout', 'web'];

  const beats = d.select().from(schema.diagHeartbeats).all();
  const containers = expected.map((name) => {
    const b = beats.find((x) => x.container === name);
    return b
      ? { name, ok: now - b.lastSeen < 90_000, startedAt: b.startedAt, lastSeen: b.lastSeen, rssMb: b.rssMb, cpuPct: b.cpuPct, lagMs: b.lagMs }
      : { name, ok: false, startedAt: null, lastSeen: null, rssMb: null, cpuPct: null, lagMs: null };
  });
  const lastCall: Partial<Record<Link, number>> = {};
  for (const b of beats) {
    for (const [k, v] of Object.entries(JSON.parse(b.lastCall) as Record<Link, number>)) lastCall[k as Link] = Math.max(lastCall[k as Link] ?? 0, v);
  }
  for (const [k, v] of Object.entries(st.lastCall)) lastCall[k as Link] = Math.max(lastCall[k as Link] ?? 0, v);

  const rows = d.select().from(t).where(gte(t.hour, since7)).all();
  const firstHour = d.select({ h: sql<number>`min(${t.hour})` }).from(t).get()?.h ?? now;
  const days = Math.min(7, Math.max(1, (now - Math.max(firstHour, since7)) / DAY));

  const links = LINKS.map((l) => {
    const mine = rows.filter((r) => r.link === l.link);
    const sum = (f: (r: typeof rows[number]) => number, rs = mine) => rs.reduce((a, r) => a + f(r), 0);
    const total = sum((r) => r.count);
    const byEndpoint = new Map<string, number>();
    for (const r of mine) byEndpoint.set(r.endpoint, (byEndpoint.get(r.endpoint) ?? 0) + r.count);
    const last = lastCall[l.link] ?? null;
    return {
      ...l,
      perDay: Math.round(total / days),
      today: sum((r) => r.count, mine.filter((r) => r.hour >= midnight)),
      errors24h: sum((r) => r.errors, mine.filter((r) => r.hour >= now - DAY)),
      avgMs: total ? Math.round(sum((r) => r.totalMs) / total) : null,
      maxMs: mine.length ? Math.max(...mine.map((r) => r.maxMs)) : null,
      last,
      quiet: !!(l.quietAfter && last && now - last > l.quietAfter),
      endpoints: [...byEndpoint].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([endpoint, n]) => ({ endpoint, perDay: Math.round(n / days) })),
    };
  });

  const byUser = new Map<string, { user: string; link: string; requests: number; errors: number }>();
  for (const r of rows) {
    if (!r.user) continue;
    const u = byUser.get(r.user) ?? { user: r.user, link: r.link, requests: 0, errors: 0 };
    u.requests += r.count;
    u.errors += r.errors;
    if (r.link === 'agent') u.link = 'agent';
    byUser.set(r.user, u);
  }
  const users = [...byUser.values()].sort((a, b) => b.requests - a.requests).slice(0, 8)
    .map((u) => ({ ...u, perDay: Math.round(u.requests / days) }));

  const problems = d.select().from(schema.diagProblems).orderBy(desc(schema.diagProblems.lastAt)).limit(50).all();

  // what is wrong right now, in plain words ("web" is tlis.sk here, so the curator's containers get their own names)
  const issues: string[] = [];
  const NAME: Record<string, string> = { playout: 'Kurátor playout', web: 'Kurátor app', all: 'Kurátor' };
  for (const b of containers) {
    const c = { ...b, name: NAME[b.name] ?? b.name };
    if (!c.ok) issues.push(c.lastSeen ? `Kontajner ${c.name} sa neozval od ${new Date(c.lastSeen).toLocaleString('sk-SK')}.` : `Kontajner ${c.name} sa ešte nikdy neozval.`);
    else if (c.lagMs != null && c.lagMs > 200) issues.push(`Kontajner ${c.name} je preťažený (oneskorenie ${c.lagMs} ms).`);
  }
  for (const l of links) if (l.quiet) issues.push(`${l.from} → ${l.to}: ticho od ${new Date(l.last!).toLocaleTimeString('sk-SK')}.`);
  const recent = problems.filter((p) => p.lastAt >= now - HOUR);
  if (recent.length) issues.push(`${recent.length} ${recent.length === 1 ? 'problém' : recent.length < 5 ? 'problémy' : 'problémov'} za poslednú hodinu.`);

  return { now, days: Math.round(days * 10) / 10, issues, containers, links, users, problems };
}
