// Recordings (Záznamy): liquidsoap writes the main stream into REPLAY_DIR as one mp3 per hour,
// "tlis-replay-YYYY-MM-DDTHH-MM-SS.mp3" (local start time; a restart mid-hour starts a new file).
// We list them, serve them with a signed URL and delete the ones older than REPLAY_KEEP_DAYS.
// What played in them comes from play_log (every item handed to liquidsoap, with the time it really started) and
// live_sessions (studio connected); that history is kept for good, only the audio expires.
import fs from 'node:fs';
import path from 'node:path';
import { and, asc, eq, gte, isNotNull, lt } from 'drizzle-orm';
import { db, schema } from '@/db';
import { liveSessions } from './live';
import { signedUrl, signatureOk } from './preview';

export const REPLAY_DIR = process.env.REPLAY_DIR ?? '/replay';
export const KEEP_DAYS = Math.max(1, Number(process.env.REPLAY_KEEP_DAYS) || 3);
const BYTES_PER_SEC = 256_000 / 8; // liquidsoap records 256 kbps CBR, so the size gives the length
const NAME = /^tlis-replay-(\d{4})-(\d\d)-(\d\d)T(\d\d)-(\d\d)-(\d\d)\.mp3$/;
const DAY = 86_400_000;

export interface Recording { name: string; start: number; end: number; bytes: number; growing: boolean; url: string }

export const recordingPath = (name: string) => (NAME.test(name) ? path.join(REPLAY_DIR, name) : null);
export const recordingOk = (name: string, exp: number, sig: string) => signatureOk(`replay:${name}`, exp, sig);

export function listRecordings(now = Date.now()): Recording[] {
  let names: string[];
  try { names = fs.readdirSync(REPLAY_DIR); } catch { return []; }
  const out: Recording[] = [];
  for (const name of names) {
    const m = NAME.exec(name);
    if (!m) continue;
    const [, y, mo, d, h, mi, s] = m.map(Number);
    const start = new Date(y, mo - 1, d, h, mi, s).getTime();
    let st: fs.Stats;
    try { st = fs.statSync(path.join(REPLAY_DIR, name)); } catch { continue; }
    const growing = now - st.mtimeMs < 60_000;
    out.push({
      name, start, end: growing ? now : start + Math.round((st.size / BYTES_PER_SEC) * 1000), bytes: st.size, growing,
      url: signedUrl(`/api/replay/${encodeURIComponent(name)}`, `replay:${name}`, now),
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Deletes recordings that started more than KEEP_DAYS ago (also the old "-raw-" copies). */
export function cleanupRecordings(now = Date.now()) {
  let names: string[];
  try { names = fs.readdirSync(REPLAY_DIR); } catch { return 0; }
  let n = 0;
  for (const name of names) {
    if (!name.startsWith('tlis-replay-')) continue;
    const abs = path.join(REPLAY_DIR, name);
    try {
      const raw = name.startsWith('tlis-replay-raw-'); // the unprocessed copy is no longer recorded
      if (raw || fs.statSync(abs).mtimeMs < now - KEEP_DAYS * DAY) { fs.rmSync(abs, { force: true }); n++; }
    } catch (e) {
      console.error('[replay] cannot delete', name, (e as Error).message);
    }
  }
  return n;
}

export function startReplayCleanup() {
  const g = globalThis as unknown as { __tlisReplay?: NodeJS.Timeout };
  if (g.__tlisReplay) return;
  const tick = () => { const n = cleanupRecordings(); if (n) console.log(`[replay] deleted ${n} old recordings`); };
  tick();
  g.__tlisReplay = setInterval(tick, 3_600_000);
}

/** What played on a stream in [from, to): items that really went on air (startedAt set), oldest first. */
export function history(stream: string, from: number, to: number) {
  const d = db();
  const rows = d.select({
    id: schema.playLog.id, at: schema.playLog.startedAt, kind: schema.playLog.kind, durationSec: schema.playLog.durationSec,
    title: schema.tracks.title, artist: schema.tracks.artist, segment: schema.segments.name, color: schema.segments.color,
  }).from(schema.playLog)
    .leftJoin(schema.tracks, eq(schema.tracks.id, schema.playLog.trackId))
    .leftJoin(schema.segments, eq(schema.segments.id, schema.playLog.segmentId))
    .where(and(eq(schema.playLog.stream, stream), isNotNull(schema.playLog.startedAt), gte(schema.playLog.startedAt, from), lt(schema.playLog.startedAt, to)))
    .orderBy(asc(schema.playLog.startedAt)).all();
  return rows.map((r) => ({ ...r, at: r.at!, title: r.title ?? '(zmazaná skladba)' }));
}

/** One local day: recordings (main stream only), what played, and when the studio was live. */
export function replayDay(stream: string, dayStart: number, isMain: boolean, now = Date.now()) {
  const next = new Date(dayStart); next.setDate(next.getDate() + 1);
  const dayEnd = next.getTime();
  return {
    day: dayStart, keepDays: KEEP_DAYS,
    recordings: isMain ? listRecordings(now).filter((r) => r.start < dayEnd && r.end > dayStart) : [],
    items: history(stream, dayStart, dayEnd),
    live: isMain ? liveSessions(dayStart, dayEnd, now) : [],
  };
}
