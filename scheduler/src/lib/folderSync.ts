// Folders linked to a segment (segment_folders): every fitting track in the folder or its subfolders is in the segment
// as an ordinary segment_tracks row with via_folder set, so the picker and every list need to know nothing about links.
// syncFolders() brings those rows in step; it runs after every change of tracks, folders or segments (lib/changes.ts).
import { and, eq, isNotNull } from 'drizzle-orm';
import { db, schema } from '@/db';

export const inFolder = (folder: string, root: string) => folder === root || folder.startsWith(`${root}/`);

/** Returns true when something was added or removed. */
export function syncFolders(now = Date.now()): boolean {
  const d = db();
  const st = schema.segmentTracks;
  const links = d.select().from(schema.segmentFolders).all();
  const have = d.select().from(st).where(isNotNull(st.viaFolder)).all();
  if (!links.length && !have.length) return false;
  return d.transaction((tx) => {
    let changed = false;
    const key = (s: number, t: number, r: string) => `${s}|${t}|${r}`;
    const tracks = links.length ? tx.select({ id: schema.tracks.id, folder: schema.tracks.folder, kind: schema.tracks.kind }).from(schema.tracks).all() : [];
    // a song the age rule took out stays out, until its folder is linked again or it is added by hand
    const expired = new Map<string, number>();
    for (const x of tx.select().from(schema.segmentExpired).all()) {
      const k = key(x.segmentId, x.trackId, 'song');
      expired.set(k, Math.max(expired.get(k) ?? 0, x.at));
    }
    const want = new Map<string, { segmentId: number; trackId: number; role: 'song' | 'jingle'; viaFolder: string }>();
    for (const l of links) {
      for (const t of tracks) {
        if (!inFolder(t.folder, l.folder)) continue;
        if (l.role === 'jingle' ? t.kind !== 'jingle' : t.kind !== 'song' && t.kind !== 'recording') continue;
        const k = key(l.segmentId, t.id, l.role);
        if ((expired.get(k) ?? 0) >= l.createdAt || want.has(k)) continue;
        want.set(k, { segmentId: l.segmentId, trackId: t.id, role: l.role, viaFolder: l.folder });
      }
    }
    const row = (x: { segmentId: number; trackId: number; role: 'song' | 'jingle' }) => and(eq(st.segmentId, x.segmentId), eq(st.trackId, x.trackId), eq(st.role, x.role));
    for (const h of have) {
      const w = want.get(key(h.segmentId, h.trackId, h.role));
      if (!w) { tx.delete(st).where(row(h)).run(); changed = true; }
      else if (w.viaFolder !== h.viaFolder) { tx.update(st).set({ viaFolder: w.viaFolder }).where(row(h)).run(); changed = true; }
    }
    const haveKeys = new Set(have.map((h) => key(h.segmentId, h.trackId, h.role)));
    for (const [k, w] of want) {
      if (haveKeys.has(k)) continue;
      // already there by hand: that row stays as it is
      if (tx.insert(st).values({ ...w, position: 100_000 + w.trackId, addedAt: now }).onConflictDoNothing().run().changes) changed = true;
    }
    return changed;
  });
}
