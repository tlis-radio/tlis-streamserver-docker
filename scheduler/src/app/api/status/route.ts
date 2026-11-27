// Icecast layer: listeners + stream title from Icecast's status JSON, and what the scheduler put on air.
import { diagFetch } from '@/lib/diag';
import { desc, eq, isNotNull } from 'drizzle-orm';
import { db, schema } from '@/db';
import { route, requireUser } from '@/lib/auth';
import { activeAt } from '@/lib/schedule';
import { streamNames } from '@/lib/streams';

export const dynamic = 'force-dynamic';
const ICECAST_URL = process.env.ICECAST_URL ?? 'http://icecast:8000';

type Source = { listenurl?: string; listeners?: number; title?: string; server_name?: string };

export const GET = route(async (req) => {
  await requireUser(req);
  let mounts: { mount: string; listeners: number; title: string | null }[] = [];
  let icecastError: string | null = null;
  try {
    const r = await diagFetch('icecast', `${ICECAST_URL}/status-json.xsl`, { signal: AbortSignal.timeout(3000) });
    const src = (await r.json()).icestats?.source as Source | Source[] | undefined;
    mounts = (Array.isArray(src) ? src : src ? [src] : []).map((s) => ({
      mount: s.listenurl ? new URL(s.listenurl).pathname : '?', listeners: s.listeners ?? 0, title: s.title ?? null,
    }));
  } catch (e) {
    icecastError = (e as Error).message;
  }
  const d = db();
  const last = d.select().from(schema.playLog).where(isNotNull(schema.playLog.startedAt)).orderBy(desc(schema.playLog.startedAt)).limit(1).get();
  const track = last?.trackId ? d.select().from(schema.tracks).where(eq(schema.tracks.id, last.trackId)).get() : undefined;
  const seg = last?.segmentId ? d.select().from(schema.segments).where(eq(schema.segments.id, last.segmentId)).get() : undefined;
  const onAir = streamNames().map((stream) => ({ stream, rule: activeAt(Date.now(), stream) }));
  return Response.json({
    mounts, icecastError,
    lastScheduled: last ? { kind: last.kind, startedAt: last.startedAt, title: track?.title ?? null, artist: track?.artist ?? null, segment: seg?.name ?? null } : null,
    onAir,
  });
});
