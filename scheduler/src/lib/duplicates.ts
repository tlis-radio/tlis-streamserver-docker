// Is an uploaded track in the library already? The same artist and title = exact; nearly the same (a typo, another
// mix, "feat." written differently) = close, which is only a question: "Dead Magick I" and "Dead Magick II" are two songs.
import { and, eq, inArray, ne } from 'drizzle-orm';
import { db, schema } from '@/db';
import { trackOut, type TrackRow } from './tracks';

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Without (…), […] and "feat. …". */
const core = (s: string) => plain(s.replace(/[([].*?[)\]]/g, ' ').replace(/\b(feat|ft)\b\.? .*$/i, '')) || plain(s);
const lead = (s: string) => core(s.split(/,|;|\/| & | x | feat\.? | ft\.? /i)[0]);

function names(t: Pick<TrackRow, 'title' | 'artist'>) {
  // a file without tags is called "Artist - Title"
  const cut = t.artist ? null : /^(.+?) [-–] (.+)$/.exec(t.title);
  const artist = t.artist ?? cut?.[1] ?? '', title = cut?.[2] ?? t.title;
  return { artist: plain(artist), title: plain(title), core: core(title), lead: lead(artist) };
}

/** Edit distance, given up above `max`. */
function near(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...next) > max) return false;
    row = next;
  }
  return row[b.length] <= max;
}

export type Match = 'exact' | 'close' | null;
export function compare(x: Pick<TrackRow, 'title' | 'artist' | 'durationSec'>, y: Pick<TrackRow, 'title' | 'artist' | 'durationSec'>): Match {
  const a = names(x), b = names(y);
  if (!a.title || !b.title) return null;
  // one of them has no artist at all: only the same title and length says something
  if (!a.artist || !b.artist) return a.title === b.title && Math.abs(x.durationSec - y.durationSec) <= 2 ? 'close' : null;
  if (a.title === b.title && a.artist === b.artist) return 'exact';
  if (a.core === b.core && a.lead === b.lead) return 'close';
  const p = `${a.lead} ${a.core}`, q = `${b.lead} ${b.core}`;
  return near(p, q, Math.max(1, Math.min(3, Math.floor(p.length * 0.12)))) ? 'close' : null;
}

/** Tracks like this one, exact ones first, the oldest first, with the bloky they are in (hidden ones only counted out). */
export function duplicatesOf(t: TrackRow) {
  const d = db();
  const kinds: ('song' | 'recording' | 'jingle')[] = t.kind === 'jingle' ? ['jingle'] : ['song', 'recording'];
  const found = d.select().from(schema.tracks).where(and(ne(schema.tracks.id, t.id), inArray(schema.tracks.kind, kinds))).orderBy(schema.tracks.id).all()
    .map((x) => ({ x, match: compare(t, x) })).filter((m) => m.match)
    .sort((a, b) => Number(b.match === 'exact') - Number(a.match === 'exact')).slice(0, 5);
  return found.map(({ x, match }) => ({
    match: match!, track: trackOut(x),
    segments: [...new Set(d.select({ name: schema.segments.name }).from(schema.segmentTracks).innerJoin(schema.segments, eq(schema.segments.id, schema.segmentTracks.segmentId))
      .where(and(eq(schema.segmentTracks.trackId, x.id), eq(schema.segments.dupHidden, false))).all().map((s) => s.name))],
  }));
}
