// The age rule of a segment: expire_days after a song was added to it, the song goes out (expire_to = null) or moves to
// another segment. Every such move is written to segment_expired. Runs every minute in the web container.
import { and, eq, gt } from 'drizzle-orm';
import { db, schema } from '@/db';
import { changed } from './changes';

const DAY = 86_400_000;

export function expireSongs(now = Date.now()): number {
  const d = db();
  const st = schema.segmentTracks;
  let n = 0;
  for (const s of d.select().from(schema.segments).where(gt(schema.segments.expireDays, 0)).all()) {
    const old = d.select().from(st).where(and(eq(st.segmentId, s.id), eq(st.role, 'song'))).all().filter((x) => x.addedAt + s.expireDays * DAY <= now);
    if (!old.length) continue;
    d.transaction((tx) => {
      for (const x of old) {
        tx.delete(st).where(and(eq(st.segmentId, s.id), eq(st.trackId, x.trackId), eq(st.role, 'song'))).run();
        if (s.expireTo) tx.insert(st).values({ segmentId: s.expireTo, trackId: x.trackId, role: 'song', position: 100_000 + x.trackId, addedAt: now }).onConflictDoNothing().run();
        tx.insert(schema.segmentExpired).values({ segmentId: s.id, trackId: x.trackId, toSegmentId: s.expireTo, addedAt: x.addedAt, at: now }).run();
      }
    });
    n += old.length;
  }
  if (n) changed(['segments']);
  return n;
}

export function startExpiry() {
  const g = globalThis as unknown as { __tlisExpiry?: NodeJS.Timeout };
  if (g.__tlisExpiry) return;
  const tick = () => { try { const n = expireSongs(); if (n) console.log(`[expiry] ${n} songs left their segment`); } catch (e) { console.error('[expiry]', e); } };
  tick();
  g.__tlisExpiry = setInterval(tick, 60_000);
}
