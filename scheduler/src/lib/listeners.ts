// Listener statistics. Every POLL_MS we read Icecast's client list (/admin/listclients, admin auth) for each public
// mount and keep:
//   - one listener per IP + user agent, so a bot that reconnects every 20 minutes stays ONE listener with many sessions
//   - one session per Icecast connection
//   - one sample per poll (connections / humans / segment on air) for graphs
//
// Bot detection (any of these; an admin's manual override wins):
//   ua        user agent is empty or a known tool/bot (curl, python, ffmpeg/Lavf, RadioTools, crawlers...)
//   nonstop   on air for more than NONSTOP_H hours in one go (sessions less than VISIT_GAP apart are joined)
//   periodic  4+ sessions in one go with nearly identical lengths (the 20-minute reconnect pattern)
//   flood     more than FLOOD_MAX simultaneous connections from the same IP + agent
//
// Real IPs need Icecast to trust the reverse proxy (X-Forwarded-For), see icecast/start.sh ICECAST_TRUSTED_PROXY.
import { createHash } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNull, or } from 'drizzle-orm';
import { db, schema } from '@/db';
import { streamNames } from './streams';
import { diagFetch, problem } from './diag';

const ICECAST_URL = process.env.ICECAST_URL ?? 'http://icecast:8000';
const ADMIN_USER = process.env.ICECAST_ADMIN_USERNAME ?? 'admin';
const ADMIN_PASS = process.env.ICECAST_ADMIN_PASSWORD ?? '';
/** Every mountpoint's /<name>.mp3, or LISTENER_MOUNTS. */
export const mounts = () => (process.env.LISTENER_MOUNTS ?? streamNames().map((s) => `/${s}.mp3`).join(','))
  .split(',').map((m) => m.trim()).filter(Boolean);
export const POLL_MS = 30_000;

const VISIT_GAP = 30 * 60_000;
const NONSTOP_H = 8;
const FLOOD_MAX = 5;
const BOT_UA = /^$|bot|crawl|spider|curl|wget|python|go-http|java\/|okhttp|libwww|httpclient|axios|node-fetch|ffmpeg|lavf|gstreamer|streamripper|radiotools|icecast|liquidsoap|monitor|uptime|check|probe|nsplayer/i;

type Listener = typeof schema.listeners.$inferSelect;
type Session = typeof schema.listenerSessions.$inferSelect;
interface Client { id: string; ip: string; ua: string; connected: number }

const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const tag = (block: string, name: string) => unxml(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i').exec(block)?.[1]?.trim() ?? '');

async function listClients(mount: string): Promise<Client[] | null> {
  const r = await diagFetch('icecast', `${ICECAST_URL}/admin/listclients?mount=${encodeURIComponent(mount)}`, {
    headers: { Authorization: `Basic ${Buffer.from(`${ADMIN_USER}:${ADMIN_PASS}`).toString('base64')}` },
    signal: AbortSignal.timeout(5000),
  });
  if (r.status === 400 || r.status === 404) return null; // mount not live right now
  if (!r.ok) throw new Error(`listclients ${mount}: HTTP ${r.status}`);
  const xml = await r.text();
  // Icecast 2.5 answers a failed admin login with HTTP 200 and an <incident> report
  if (/<incident>/i.test(xml)) {
    const text = tag(xml, 'text');
    if (/source does not exist|not found|not available/i.test(text)) return null;
    throw new Error(`listclients ${mount}: ${text || 'incident'} (check ICECAST_ADMIN_USERNAME / ICECAST_ADMIN_PASSWORD)`);
  }
  return [...xml.matchAll(/<listener\b([^>]*)>([\s\S]*?)<\/listener>/gi)].map(([, attrs, body]) => ({
    id: tag(body, 'ID') || /id="([^"]+)"/.exec(attrs)?.[1] || '',
    ip: tag(body, 'IP'),
    ua: tag(body, 'UserAgent'),
    connected: Number(tag(body, 'Connected')) || 0,
  })).filter((c) => c.id);
}

export const fingerprint = (ip: string, ua: string) => createHash('sha256').update(`${ip}\n${ua}`).digest('hex').slice(0, 32);

/** Sessions → "visits": sessions less than VISIT_GAP apart are one continuous stay. */
export function visits(sessions: Pick<Session, 'startedAt' | 'lastSeen'>[]) {
  const s = [...sessions].sort((a, b) => a.startedAt - b.startedAt);
  const out: { start: number; end: number; lengths: number[] }[] = [];
  for (const x of s) {
    const v = out[out.length - 1];
    if (v && x.startedAt - v.end < VISIT_GAP) { v.end = Math.max(v.end, x.lastSeen); v.lengths.push(x.lastSeen - x.startedAt); }
    else out.push({ start: x.startedAt, end: x.lastSeen, lengths: [x.lastSeen - x.startedAt] });
  }
  return out;
}

export function classify(l: Pick<Listener, 'userAgent' | 'override'>, sessions: Pick<Session, 'startedAt' | 'lastSeen'>[], concurrent = 0): { isBot: boolean; reason: string | null } {
  if (l.override) return { isBot: l.override === 'bot', reason: l.override === 'bot' ? 'manuálne' : null };
  if (BOT_UA.test(l.userAgent)) return { isBot: true, reason: 'ua' };
  if (concurrent > FLOOD_MAX) return { isBot: true, reason: `flood: ${concurrent} spojení naraz` };
  for (const v of visits(sessions)) {
    const hours = (v.end - v.start) / 3_600_000;
    if (hours > NONSTOP_H) return { isBot: true, reason: `nonstop: ${Math.round(hours)} h` };
    // lengths of the sessions that were cut by a reconnect (the last one may still be running)
    const done = v.lengths.slice(0, -1);
    if (done.length >= 3) {
      const mean = done.reduce((a, b) => a + b, 0) / done.length;
      const sd = Math.sqrt(done.reduce((a, b) => a + (b - mean) ** 2, 0) / done.length);
      if (mean > 60_000 && sd / mean < 0.15) return { isBot: true, reason: `periodic: reconnect každých ~${Math.round(mean / 60_000)} min` };
    }
  }
  return { isBot: false, reason: null };
}

/** Segment the scheduler has on air right now on this mount (null = something else, e.g. the studio). */
function segmentOnAir(now: number, mount: string): string | null {
  const all = streamNames();
  const stream = all.find((s) => mount === `/${s}.mp3`) ?? all[0];
  const d = db();
  const last = d.select().from(schema.playLog).where(eq(schema.playLog.stream, stream)).orderBy(desc(schema.playLog.startedAt)).limit(1).get();
  if (!last?.startedAt || last.startedAt + last.durationSec * 1000 + 60_000 < now || !last.segmentId) return null;
  return d.select({ name: schema.segments.name }).from(schema.segments).where(eq(schema.segments.id, last.segmentId)).get()?.name ?? null;
}

export async function pollOnce(now = Date.now()) {
  const d = db();
  const seenSessionIds = new Set<number>();
  const touched = new Set<number>();
  const concurrentByListener = new Map<number, number>();
  const perMount: { mount: string; listenerIds: number[] }[] = [];
  const okMounts: string[] = [];

  for (const mount of mounts()) {
    let clients: Client[] | null;
    try { clients = await listClients(mount); } catch (e) {
      console.error('[listeners]', (e as Error).message);
      problem('icecast', `Štatistiky poslucháčov: ${(e as Error).message}`);
      continue;
    }
    okMounts.push(mount);
    if (!clients) {
      // liquidsoap keeps every mountpoint fed (curator or offline tone), so no source means liquidsoap → Icecast is broken
      // (not in the first 2 minutes: after a deploy liquidsoap connects a few seconds after we start polling)
      if (process.uptime() > 120) problem('icecast', `${mount} nemá zdroj: liquidsoap do Icecastu nevysiela`);
      perMount.push({ mount, listenerIds: [] });
      continue;
    }
    const ids: number[] = [];
    for (const c of clients) {
      const fp = fingerprint(c.ip, c.ua);
      let l = d.select().from(schema.listeners).where(eq(schema.listeners.fingerprint, fp)).get();
      if (!l) l = d.insert(schema.listeners).values({ fingerprint: fp, ip: c.ip, userAgent: c.ua.slice(0, 500), firstSeen: now - c.connected * 1000, lastSeen: now }).returning().get();
      const open = d.select().from(schema.listenerSessions).where(and(
        eq(schema.listenerSessions.icecastId, c.id), eq(schema.listenerSessions.mount, mount), isNull(schema.listenerSessions.endedAt))).get();
      if (open) {
        d.update(schema.listenerSessions).set({ lastSeen: now }).where(eq(schema.listenerSessions.id, open.id)).run();
        seenSessionIds.add(open.id);
      } else {
        const s = d.insert(schema.listenerSessions).values({ listenerId: l.id, icecastId: c.id, mount, startedAt: now - c.connected * 1000, lastSeen: now }).returning().get();
        d.update(schema.listeners).set({ sessions: l.sessions + 1 }).where(eq(schema.listeners.id, l.id)).run();
        seenSessionIds.add(s.id);
      }
      d.update(schema.listeners).set({ lastSeen: now }).where(eq(schema.listeners.id, l.id)).run();
      touched.add(l.id);
      ids.push(l.id);
      concurrentByListener.set(l.id, (concurrentByListener.get(l.id) ?? 0) + 1);
    }
    perMount.push({ mount, listenerIds: ids });
  }

  // close sessions that disappeared (only on mounts we could read, so an Icecast hiccup doesn't end everyone)
  if (okMounts.length) {
    const open = d.select().from(schema.listenerSessions).where(and(isNull(schema.listenerSessions.endedAt), inArray(schema.listenerSessions.mount, okMounts))).all();
    for (const s of open) {
      if (seenSessionIds.has(s.id)) continue;
      d.update(schema.listenerSessions).set({ endedAt: s.lastSeen }).where(eq(schema.listenerSessions.id, s.id)).run();
      touched.add(s.listenerId);
    }
  }

  // re-classify everyone we touched, update their total listening time
  for (const id of touched) {
    const l = d.select().from(schema.listeners).where(eq(schema.listeners.id, id)).get();
    if (!l) continue;
    const sessions = d.select().from(schema.listenerSessions).where(eq(schema.listenerSessions.listenerId, id)).all();
    const c = classify(l, sessions, concurrentByListener.get(id) ?? 0);
    const totalSec = Math.round(sessions.reduce((a, s) => a + (s.lastSeen - s.startedAt), 0) / 1000);
    // once flagged by a pattern, stay flagged (the pattern may scroll out of view later)
    const isBot = c.isBot || (l.isBot && !l.override);
    d.update(schema.listeners).set({ isBot, botReason: c.isBot ? c.reason : l.override === 'human' ? null : l.botReason, totalSec }).where(eq(schema.listeners.id, id)).run();
  }

  const bots = new Set(touched.size ? d.select({ id: schema.listeners.id }).from(schema.listeners)
    .where(and(inArray(schema.listeners.id, [...touched]), eq(schema.listeners.isBot, true))).all().map((r) => r.id) : []);
  for (const m of perMount) {
    const segment = segmentOnAir(now, m.mount);
    d.insert(schema.listenerSamples).values({ at: now, mount: m.mount, total: m.listenerIds.length, humans: m.listenerIds.filter((id) => !bots.has(id)).length, segment }).run();
  }
}

/** Started from instrumentation.ts once per server process. */
export function startPoller() {
  const g = globalThis as unknown as { __tlisPoller?: NodeJS.Timeout };
  if (g.__tlisPoller || !ADMIN_PASS) {
    if (!ADMIN_PASS) console.warn('[listeners] ICECAST_ADMIN_PASSWORD not set, listener statistics are off');
    return;
  }
  const tick = () => pollOnce().catch((e) => console.error('[listeners] poll failed', e));
  tick();
  g.__tlisPoller = setInterval(tick, POLL_MS);
}

// ---------- read side ----------
const DAY = 86_400_000;
export const maskIp = (ip: string) => ip.includes(':') ? ip.split(':').slice(0, 3).join(':') + ':…' : ip.replace(/\.\d+$/, '.x');

/** Everything for the Poslucháči screen. */
export function listenerStats(opts: { days: number; fullIps: boolean }) {
  const d = db();
  const now = Date.now();
  const from = now - opts.days * DAY;
  const ip = (x: string) => opts.fullIps ? x : maskIp(x);

  const live = d.select({ s: schema.listenerSessions, l: schema.listeners }).from(schema.listenerSessions)
    .innerJoin(schema.listeners, eq(schema.listeners.id, schema.listenerSessions.listenerId))
    .where(isNull(schema.listenerSessions.endedAt)).all()
    .map(({ s, l }) => ({ sessionId: s.id, listenerId: l.id, mount: s.mount, ip: ip(l.ip), userAgent: l.userAgent, since: s.startedAt, sessions: l.sessions, isBot: l.isBot, botReason: l.botReason, override: l.override }));

  // graph: humans + all connections, summed over mounts per poll, bucketed
  const bucket = opts.days <= 1 ? 5 * 60_000 : opts.days <= 7 ? 3_600_000 : 6 * 3_600_000;
  const samples = d.select().from(schema.listenerSamples).where(gte(schema.listenerSamples.at, from)).all();
  const perPoll = new Map<number, { humans: number; total: number; segment: string | null }>();
  for (const s of samples) {
    const p = perPoll.get(s.at) ?? { humans: 0, total: 0, segment: s.segment };
    p.humans += s.humans; p.total += s.total; perPoll.set(s.at, p);
  }
  // off = people connected to Icecast whom no player on the website reported: radio apps, catalogs, the mp3 address.
  // Unknown (null) before the website started reporting.
  const times = [...perPoll.keys()].sort((a, b) => a - b);
  const onWeb = webOn(times, from - WEB_AFTER);
  const reportsFrom = d.select({ at: schema.webListens.startedAt }).from(schema.webListens).orderBy(schema.webListens.id).limit(1).get()?.at ?? Infinity;
  const buckets = new Map<number, { humans: number; total: number; off: number | null }>();
  times.forEach((at, i) => {
    const p = perPoll.get(at)!;
    const k = Math.floor(at / bucket) * bucket;
    const b = buckets.get(k) ?? { humans: 0, total: 0, off: null };
    b.humans = Math.max(b.humans, p.humans); b.total = Math.max(b.total, p.total);
    if (at >= reportsFrom) b.off = Math.max(b.off ?? 0, p.humans - onWeb[i]);
    buckets.set(k, b);
  });
  const series = [...buckets].sort((a, b) => a[0] - b[0]).map(([at, b]) => ({ at, ...b }));

  // per segment: average humans while it was on air
  const seg = new Map<string, { sum: number; n: number; peak: number }>();
  for (const p of perPoll.values()) {
    const k = p.segment ?? 'Štúdio / mimo plánovača';
    const x = seg.get(k) ?? { sum: 0, n: 0, peak: 0 };
    x.sum += p.humans; x.n++; x.peak = Math.max(x.peak, p.humans); seg.set(k, x);
  }
  const segments = [...seg].map(([name, x]) => ({ name, avg: Math.round((x.sum / x.n) * 10) / 10, peak: x.peak, minutes: Math.round((x.n * POLL_MS) / 60_000) }))
    .sort((a, b) => b.avg - a.avg);

  // per day (humans only): unique listeners, listening hours, average session, peak
  const sessions = d.select({ s: schema.listenerSessions, isBot: schema.listeners.isBot }).from(schema.listenerSessions)
    .innerJoin(schema.listeners, eq(schema.listeners.id, schema.listenerSessions.listenerId))
    .where(or(gte(schema.listenerSessions.lastSeen, from), isNull(schema.listenerSessions.endedAt))).all();
  const dayKey = (t: number) => { const x = new Date(t); x.setHours(0, 0, 0, 0); return x.getTime(); };
  const days = new Map<number, { listeners: Set<number>; ms: number; sessions: number; peak: number; bots: Set<number> }>();
  const dayOf = (k: number) => { let v = days.get(k); if (!v) days.set(k, v = { listeners: new Set(), ms: 0, sessions: 0, peak: 0, bots: new Set() }); return v; };
  for (const { s, isBot } of sessions) {
    for (let k = dayKey(Math.max(s.startedAt, from)); k <= s.lastSeen; k = dayKey(k + DAY + 3_600_000)) {
      const v = dayOf(k);
      if (isBot) { v.bots.add(s.listenerId); continue; }
      const overlap = Math.min(s.lastSeen, k + DAY) - Math.max(s.startedAt, k);
      if (overlap <= 0) continue;
      v.listeners.add(s.listenerId); v.ms += overlap; if (s.startedAt >= k) v.sessions++;
    }
  }
  for (const [at, p] of perPoll) { const v = dayOf(dayKey(at)); v.peak = Math.max(v.peak, p.humans); }
  const daily = [...days].filter(([k]) => k >= dayKey(from)).sort((a, b) => b[0] - a[0]).map(([day, v]) => ({
    day, listeners: v.listeners.size, hours: Math.round(v.ms / 360_000) / 10, avgMin: v.sessions ? Math.round(v.ms / v.sessions / 60_000) : 0, peak: v.peak, bots: v.bots.size,
  }));

  const bots = d.select().from(schema.listeners).where(and(eq(schema.listeners.isBot, true), gte(schema.listeners.lastSeen, from)))
    .orderBy(desc(schema.listeners.totalSec)).limit(50).all()
    .map((l) => ({ id: l.id, ip: ip(l.ip), userAgent: l.userAgent, sessions: l.sessions, hours: Math.round(l.totalSec / 360) / 10, reason: l.botReason, override: l.override, lastSeen: l.lastSeen }));

  const liveHumans = live.filter((l) => !l.isBot).length;
  const offNow = Math.max(0, liveHumans - webOn([now], now - WEB_AFTER)[0]);

  return { live, offNow, series, bucket, segments, daily, bots, mounts: mounts() };
}

// A player on the website beats about every 15 s and we poll Icecast every 30 s: this much either side still counts.
const WEB_BEFORE = 20_000;
const WEB_AFTER = 30_000;

/** How many players on the website were on at each of these moments (ascending), from their own reports. */
function webOn(times: number[], from: number): number[] {
  const wl = schema.webListens;
  const rows = db().select({ session: wl.session, start: wl.startedAt, end: wl.lastSeen }).from(wl)
    .where(gte(wl.lastSeen, from)).all().sort((a, b) => a.start - b.start);
  let next = 0, on: typeof rows = [];
  return times.map((at) => {
    while (next < rows.length && rows[next].start - WEB_BEFORE <= at) on.push(rows[next++]);
    on = on.filter((x) => x.end + WEB_AFTER >= at);
    return new Set(on.map((x) => x.session)).size;
  });
}

export function setOverride(listenerId: number, override: 'human' | 'bot' | null) {
  const d = db();
  const l = d.select().from(schema.listeners).where(eq(schema.listeners.id, listenerId)).get();
  if (!l) return;
  const sessions = d.select().from(schema.listenerSessions).where(eq(schema.listenerSessions.listenerId, l.id)).all();
  const c = classify({ ...l, override }, sessions);
  d.update(schema.listeners).set({ override, isBot: c.isBot, botReason: c.reason }).where(eq(schema.listeners.id, l.id)).run();
}
