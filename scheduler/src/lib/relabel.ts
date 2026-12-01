// Speakers again: decides anew who says which sentence of a finished transcript, without transcribing it again.
//
// Guessing how many people speak is what goes wrong (one host reading over a music bed came out as three people, a
// two-person interview as one). So the count can be given: "2" means two people, the station's jingles not counted
// (they are found by their text and get the speaker S0, see transcriptEdit.ts).
//   1 person     nothing to listen to: every sentence that is not a jingle is S1, done at once.
//   2 or more    a job for the worker: it measures the voice of every sentence once (no whisper, a fraction of the
//                transcription time) and sorts them into exactly that many.
//   not given    the worker guesses the number as before, only without the jingles in the way.
// The jobs wait in the setting `transcribe.relabel` and go before transcriptions: they are short and someone asked.
import { and, asc, eq, sql } from 'drizzle-orm';
import { db, schema } from '@/db';
import { HttpError, type User } from './auth';
import { getSetting, isPaused, noteWorker, setSetting } from './transcribe';
import { JINGLE, isolateJingles, settle } from './transcriptEdit';

const E = schema.archiveEpisodes, T = schema.transcripts, S = schema.transcriptSentences;
type Tx = Parameters<Parameters<ReturnType<typeof db>['transaction']>[0]>[0];
const KEY = 'transcribe.relabel';
/** A worker that has not reported for this long has lost the job. */
const LEASE_MS = 3 * 60_000;
export const MAX_SPEAKERS = 12;

export interface RelabelEntry { episodeId: string; speakers: number | null; by: string; at: number; claimedBy?: string; claimedAt?: number }

function entries(): RelabelEntry[] {
  try { const v = JSON.parse(getSetting(KEY, '[]')); return Array.isArray(v) ? v as RelabelEntry[] : []; } catch { return []; }
}
const save = (q: RelabelEntry[]) => setSetting(KEY, JSON.stringify(q));
// "is not": sentences without a speaker count too. A function, because this file and transcriptEdit.ts import each other:
// JINGLE may not exist yet while the modules are being loaded.
const notJingle = () => sql`${S.speaker} is not ${JINGLE}`;

/** Names people gave to S1, S2 … belong to the old voices. */
const forgetNames = (episodeId: string) => db().delete(schema.settings).where(eq(schema.settings.key, `transcribe.speakers.${episodeId}`)).run();

/** S1, S2 … in the order the voices first speak (taking the jingles out can leave a hole or change who is first). */
function renumber(tx: Tx, transcriptId: number) {
  const rows = tx.select({ id: S.id, speaker: S.speaker }).from(S).where(and(eq(S.transcriptId, transcriptId), notJingle())).orderBy(asc(S.idx)).all();
  const now = new Map<string, string>();
  for (const r of rows) if (r.speaker && !now.has(r.speaker)) now.set(r.speaker, `S${now.size + 1}`);
  if ([...now].every(([a, b]) => a === b)) return;
  for (const r of rows) if (r.speaker && now.get(r.speaker) !== r.speaker) tx.update(S).set({ speaker: now.get(r.speaker)! }).where(eq(S.id, r.id)).run();
}

/** A transcript the worker has just finished: the jingles become S0 and the people are numbered without them. */
export function tidySpeakers(tx: Tx, transcriptId: number) {
  if (!isolateJingles(tx, transcriptId)) return;
  renumber(tx, transcriptId);
  settle(tx, transcriptId);
}

/** Puts one episode in line (replacing an older wish for it). */
export function queueRelabel(episodeId: string, speakers: number | null, by: string) {
  save([...entries().filter((x) => x.episodeId !== episodeId), { episodeId, speakers, by, at: Date.now() }]);
}

/** `speakers` = how many people speak (jingles not counted), or nothing to let the worker guess. */
export function requestRelabel(u: User, episodeIds: string[], speakers?: unknown) {
  const n = speakers == null || speakers === '' ? null : Math.round(Number(speakers));
  if (n !== null && !(n >= 1 && n <= MAX_SPEAKERS)) throw new HttpError(400, `speakers: 1..${MAX_SPEAKERS} (how many people speak, jingles not counted), or leave it out to let the worker guess`);
  const done: string[] = [], queued: string[] = [], skipped: { episodeId: string; why: string }[] = [];
  for (const id of [...new Set(episodeIds.map(String))].slice(0, 200)) {
    const t = db().select().from(T).where(eq(T.episodeId, id)).get();
    if (!t || t.status !== 'done') { skipped.push({ episodeId: id, why: t ? `the transcript is ${t.status}` : 'no transcript' }); continue; }
    db().transaction((tx) => {
      isolateJingles(tx, t.id);
      if (n === 1) tx.update(S).set({ speaker: 'S1' }).where(and(eq(S.transcriptId, t.id), notJingle())).run();
      settle(tx, t.id);
    });
    if (n === 1) { forgetNames(id); save(entries().filter((x) => x.episodeId !== id)); done.push(id); } else { queueRelabel(id, n, u.name); queued.push(id); }
  }
  return { speakers: n, done, queued, skipped, note: queued.length ? 'queued ones are done by the worker between transcriptions (it finishes the episode it is on first)' : undefined };
}

/** What waits, for the screens and the agent. */
export const relabelQueue = () => entries().map((x) => ({ episodeId: x.episodeId, speakers: x.speakers, by: x.by, working: !!x.claimedAt && Date.now() - x.claimedAt < LEASE_MS }));

export interface RelabelJob { kind: 'relabel'; jobId: number; episodeId: string; title: string; revision: number; speakers: number | null; segments: [number, number, number][]; audio: string }

/** A worker asks for work: a relabel job first, when there is one and the worker knows how (caps). */
export function claimRelabel(worker: string, info: { device?: string; threads?: number; caps?: unknown }): RelabelJob | null {
  if (!Array.isArray(info.caps) || !info.caps.includes('relabel') || isPaused()) return null;
  const now = Date.now();
  let q = entries();
  for (const x of q) {
    if (x.claimedBy && x.claimedBy !== worker && now - (x.claimedAt ?? 0) < LEASE_MS) continue;
    const t = db().select().from(T).where(eq(T.episodeId, x.episodeId)).get();
    if (!t || t.status !== 'done') { q = q.filter((y) => y !== x); save(q); continue; } // gone, or being transcribed again
    const segments = db().select({ idx: S.idx, s: S.startMs, e: S.endMs }).from(S).where(and(eq(S.transcriptId, t.id), notJingle())).orderBy(asc(S.idx)).all()
      .map((r): [number, number, number] => [r.idx, r.s, r.e]);
    if (!segments.length) { q = q.filter((y) => y !== x); save(q); continue; }
    x.claimedBy = worker; x.claimedAt = now;
    save(q);
    noteWorker(worker, { device: String(info.device ?? 'cpu'), threads: Number(info.threads) || 0, state: 'speakers', pct: 0 });
    const title = db().select({ title: E.title }).from(E).where(eq(E.id, x.episodeId)).get()?.title ?? x.episodeId;
    return { kind: 'relabel', jobId: t.id, episodeId: x.episodeId, title, revision: t.revision, speakers: x.speakers, segments, audio: `/api/transcribe/worker/audio/${encodeURIComponent(x.episodeId)}` };
  }
  return null;
}

export interface RelabelReport { relabel: true; jobId: number; worker: string; state: 'progress' | 'done' | 'failed'; revision?: number; phasePct?: number; labels?: [number, string | null][]; error?: string }

export function relabelReport(b: RelabelReport): { cancel: boolean; pause: boolean } {
  const t = db().select().from(T).where(eq(T.id, Number(b.jobId))).get();
  const q = entries();
  const x = t && q.find((y) => y.episodeId === t.episodeId && y.claimedBy === b.worker);
  if (!t || !x) return { cancel: true, pause: false }; // taken away, or the transcript is gone
  if (b.state === 'progress') {
    x.claimedAt = Date.now();
    save(q);
    noteWorker(b.worker, { state: 'speakers', pct: Math.max(0, Math.min(100, Math.round(Number(b.phasePct) || 0))) });
    return { cancel: false, pause: false };
  }
  noteWorker(b.worker, { state: 'idle', pct: 0 });
  if (b.state === 'failed') {
    console.error(`relabel of episode ${t.episodeId} failed: ${b.error}`);
    setSetting('transcribe.relabel.lastError', JSON.stringify({ episodeId: t.episodeId, error: String(b.error ?? '').slice(0, 500), at: Date.now() }));
    save(q.filter((y) => y !== x));
    return { cancel: false, pause: false };
  }
  // Someone corrected the transcript while the worker listened: sentence numbers may have moved, so once more.
  if (t.status !== 'done' || t.revision !== Number(b.revision)) {
    if (t.status === 'done') { delete x.claimedBy; delete x.claimedAt; save(q); } else save(q.filter((y) => y !== x));
    return { cancel: false, pause: false };
  }
  db().transaction((tx) => {
    for (const [idx, speaker] of b.labels ?? []) {
      if (speaker && /^S\d{1,3}$/.test(speaker) && speaker !== JINGLE) tx.update(S).set({ speaker }).where(and(eq(S.transcriptId, t.id), eq(S.idx, Math.round(Number(idx))), notJingle())).run();
    }
    renumber(tx, t.id);
    settle(tx, t.id);
  });
  forgetNames(t.episodeId);
  save(q.filter((y) => y !== x));
  return { cancel: false, pause: false };
}
