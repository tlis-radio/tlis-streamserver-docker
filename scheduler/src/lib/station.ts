// What is on air right now: Icecast sources (listeners, title, bitrate), the studio input, what the scheduler put on
// air, and whether the public website answers.
// Shared by /api/status (the Štúdio screen) and the MCP tool get_studio.
import { diagFetch } from '@/lib/diag';
import { desc, eq, isNotNull } from 'drizzle-orm';
import { db, schema } from '@/db';
import { currentLive } from '@/lib/live';
import { splitAt } from '@/lib/schedule';
import { streamNames } from '@/lib/streams';

const ICECAST_URL = process.env.ICECAST_URL ?? 'http://icecast:8000';
const WEBSITE_URL = process.env.WEBSITE_URL ?? 'https://tlis.sk';

type Source = {
  listenurl?: string; listeners?: number; listener_peak?: number; title?: string; server_name?: string;
  bitrate?: number; 'ice-bitrate'?: number; audio_bitrate?: number; stream_start_iso8601?: string;
};

// the website is checked at most once a minute, whoever asks
type Site = { url: string; ok: boolean; status: number | null; ms: number | null; error: string | null; at: number };
const g = globalThis as unknown as { __tlisSite?: { at: number; pending: Promise<Site> } };
function site(now: number): Promise<Site> {
  if (g.__tlisSite && now - g.__tlisSite.at < 60_000) return g.__tlisSite.pending;
  const t0 = performance.now();
  const pending = fetch(WEBSITE_URL, { signal: AbortSignal.timeout(5000), redirect: 'follow', cache: 'no-store' })
    .then((r): Site => ({ url: WEBSITE_URL, ok: r.ok, status: r.status, ms: Math.round(performance.now() - t0), error: null, at: now }))
    .catch((e: Error): Site => ({ url: WEBSITE_URL, ok: false, status: null, ms: null, error: e.message, at: now }));
  g.__tlisSite = { at: now, pending };
  return pending;
}


export async function stationStatus() {
  const now = Date.now();
  const web = site(now);
  let mounts: { mount: string; listeners: number; peak: number; title: string | null; kbps: number | null; since: number | null }[] = [];
  let icecastError: string | null = null;
  try {
    const r = await diagFetch('icecast', `${ICECAST_URL}/status-json.xsl`, { signal: AbortSignal.timeout(3000) });
    const src = (await r.json()).icestats?.source as Source | Source[] | undefined;
    mounts = (Array.isArray(src) ? src : src ? [src] : []).map((s) => ({
      mount: s.listenurl ? new URL(s.listenurl).pathname : '?', listeners: s.listeners ?? 0, peak: s.listener_peak ?? 0, title: s.title ?? null,
      kbps: s.bitrate ?? s['ice-bitrate'] ?? (s.audio_bitrate ? Math.round(s.audio_bitrate / 1000) : null),
      since: s.stream_start_iso8601 ? Date.parse(s.stream_start_iso8601) || null : null,
    }));
  } catch (e) {
    icecastError = (e as Error).message;
  }
  const d = db();
  const last = d.select().from(schema.playLog).where(isNotNull(schema.playLog.startedAt)).orderBy(desc(schema.playLog.startedAt)).limit(1).get();
  const track = last?.trackId ? d.select().from(schema.tracks).where(eq(schema.tracks.id, last.trackId)).get() : undefined;
  const seg = last?.segmentId ? d.select().from(schema.segments).where(eq(schema.segments.id, last.segmentId)).get() : undefined;
  const onAir = streamNames().map((stream) => {
    const parts = splitAt(now, stream);
    // `rule` = the one with the biggest share
    return { stream, rule: parts.reduce((a, b) => (b.pct > a.pct ? b : a)).o, split: parts.map((p) => ({ segmentId: p.o?.segmentId ?? null, pct: Math.round(p.pct) })) };
  });
  const live = currentLive(now);
  return {
    now, mounts, icecastError,
    lastScheduled: last ? { kind: last.kind, startedAt: last.startedAt, title: track?.title ?? null, artist: track?.artist ?? null, segment: seg?.name ?? null } : null,
    onAir,
    live: live ? { input: live.input, since: live.startedAt } : null,
    site: await web,
  };
}
