// Prepisovňa: transcripts of the archive (every CMS episode with audio).
//
// The work is done by a separate worker container (../../transcribe, faster-whisper) that knows nothing but this API:
//   claim   → "give me a job": the first episode in the queue, or nothing (paused, queue empty, someone else is working)
//   report  → progress with the new sentences, then done / failed. The answer tells it to pause or to drop the job.
//   audio   → the episode's audio, proxied from the CMS
// Workers pull, so the same image can run anywhere that reaches the curator (this host now, the Y-Net server or a GPU
// machine later). How many may work at once is the setting `transcribe.parallel` (default 1: one episode at a time).
//
// The queue keeps itself fed: whenever fewer than two episodes are in it (the one being worked on + one waiting), the
// newest episode without a transcript is added. Episodes added by hand simply make it longer, and nothing is added
// automatically until it is down to the one being worked on again.
import { and, asc, desc, eq, gte, inArray, like, lte, sql } from 'drizzle-orm';
import { db, schema } from '@/db';
import { CMS_URL, HttpError, canEdit, type User } from './auth';
import { diagFetch } from './diag';
import { queueRelabel, tidySpeakers } from './relabel';

const E = schema.archiveEpisodes, Q = schema.transcribeQueue, T = schema.transcripts, S = schema.transcriptSentences, H = schema.highlights;

export const MODELS = ['large-v3-turbo', 'large-v3'] as const;
export const HIGHLIGHT_KINDS = ['joke', 'punchline', 'quote', 'moment'] as const;
export type HighlightKind = typeof HIGHLIGHT_KINDS[number];
export const HIGHLIGHT_STATES = ['new', 'approved', 'used', 'rejected'] as const;
export type HighlightState = typeof HIGHLIGHT_STATES[number];
/** A worker that has not reported for this long has lost its job (crashed, redeployed). */
const LEASE_MS = 3 * 60_000;
const SYNC_EVERY = 6 * 3600_000;

// ---------- settings ----------

export function getSetting(key: string, fallback = ''): string {
  return db().select().from(schema.settings).where(eq(schema.settings.key, key)).get()?.value ?? fallback;
}
export function setSetting(key: string, value: string) {
  db().insert(schema.settings).values({ key, value }).onConflictDoUpdate({ target: schema.settings.key, set: { value } }).run();
}
/** Paused until someone presses play for the first time: the worker shares the host with the live stream. */
export const isPaused = () => getSetting('transcribe.paused', '1') === '1';
/** How eagerly music and silence are skipped: sensitive keeps a voice over a music bed, strict drops it, off transcribes everything. */
export const VAD_MODES = ['sensitive', 'strict', 'off'] as const;
export const currentVad = () => { const v = getSetting('transcribe.vad', VAD_MODES[0]); return (VAD_MODES as readonly string[]).includes(v) ? v : VAD_MODES[0]; };
export const speakersOn = () => getSetting('transcribe.speakers', '1') === '1';
export const currentModel = () => { const m = getSetting('transcribe.model', MODELS[0]); return (MODELS as readonly string[]).includes(m) ? m : MODELS[0]; };

/** state: idle | working (text) | speakers (finding who speaks when, pct = how far) | paused */
export interface WorkerInfo { name: string; lastSeen: number; device: string; threads: number; state: string; pct?: number }
export function noteWorker(name: string, patch: Partial<WorkerInfo>) {
  let all: Record<string, WorkerInfo> = {};
  try { all = JSON.parse(getSetting('transcribe.workers', '{}')); } catch { /* start over */ }
  const now = Date.now();
  for (const k of Object.keys(all)) if (now - all[k].lastSeen > 7 * 86_400_000) delete all[k];
  const prev: Partial<WorkerInfo> = all[name] ?? {};
  all[name] = { device: 'cpu', threads: 0, state: 'idle', ...prev, ...patch, name, lastSeen: now };
  setSetting('transcribe.workers', JSON.stringify(all));
}
export function workers(): (WorkerInfo & { online: boolean })[] {
  try {
    const all = JSON.parse(getSetting('transcribe.workers', '{}')) as Record<string, WorkerInfo>;
    return Object.values(all).map((w) => ({ ...w, online: Date.now() - w.lastSeen < 90_000 })).sort((a, b) => b.lastSeen - a.lastSeen);
  } catch { return []; }
}

// ---------- the archive list (mirrored from the CMS) ----------

interface EpDto { id: string | number; Title: string | null; Date: string | null; Audio: { id: string; duration?: number | null; filesize?: number | string | null } | null }
interface ShowDto { id: number; Title: string | null; Slug: string | null; Episodes?: { Episodes_id: number | string | { id: number | string } | null }[] | null }

async function cmsGet<R>(token: string, url: string): Promise<R> {
  const r = await diagFetch('cms', `${CMS_URL}${url}`, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
  if (!r.ok) throw new HttpError(502, `CMS neodpovedá (${r.status}).`);
  return (await r.json()).data as R;
}
// Directus reports audio length in seconds on some versions and milliseconds on others
const seconds = (d: number | null | undefined) => (d ? Math.round(d > 36_000 ? d / 1000 : d) : 0);

/** Reads every episode with audio from the CMS (with the user's own login, or the service token when there is no user). */
export async function syncArchive(u?: User) {
  const token = u?.token || process.env.CMS_STATS_TOKEN || '';
  const eps = await cmsGet<EpDto[]>(token, '/items/Episodes?fields=id,Title,Date,Audio.id,Audio.duration,Audio.filesize&limit=-1');
  const shows = await cmsGet<ShowDto[]>(token, '/items/Shows?fields=id,Title,Slug,Episodes.Episodes_id&limit=-1').catch(() => [] as ShowDto[]);
  const showOf = new Map<string, ShowDto>();
  for (const s of shows) for (const x of s.Episodes ?? []) {
    const id = x.Episodes_id && typeof x.Episodes_id === 'object' ? x.Episodes_id.id : x.Episodes_id;
    if (id != null) showOf.set(String(id), s);
  }
  const now = Date.now();
  const rows = eps.filter((e) => e.Audio?.id).map((e) => {
    const bytes = Number(e.Audio!.filesize) || 0;
    const s = showOf.get(String(e.id));
    return {
      id: String(e.id), title: e.Title ?? 'Bez názvu', showTitle: s?.Title ?? null, showSlug: s?.Slug ?? null, date: e.Date,
      audioId: e.Audio!.id, bytes, syncedAt: now,
      durationSec: seconds(e.Audio!.duration) || Math.round((bytes * 8) / 128_000), // most of the archive is 128 kbps mp3
    };
  });
  if (!rows.length) return 0; // an empty answer is a CMS problem, not an empty archive: keep what we have
  const d = db();
  d.transaction((tx) => {
    for (const r of rows) {
      const { id: _id, ...set } = r;
      tx.insert(E).values(r).onConflictDoUpdate({ target: E.id, set }).run();
    }
    // episodes that left the CMS go, unless they already have a transcript
    const keep = new Set(rows.map((r) => r.id));
    const have = new Set(tx.select({ e: T.episodeId }).from(T).all().map((x) => x.e));
    const gone = tx.select({ id: E.id }).from(E).all().map((x) => x.id).filter((id) => !keep.has(id) && !have.has(id));
    if (gone.length) { tx.delete(Q).where(inArray(Q.episodeId, gone)).run(); tx.delete(E).where(inArray(E.id, gone)).run(); }
  });
  setSetting('transcribe.syncedAt', String(now));
  return rows.length;
}

/** Syncs when the list is empty or old. Never throws: a CMS hiccup must not break the screen. */
export async function syncIfStale(u?: User, force = false): Promise<string | null> {
  const last = Number(getSetting('transcribe.syncedAt', '0'));
  if (!force && Date.now() - last < SYNC_EVERY) return null;
  try { await syncArchive(u); return null; } catch (e) { return (e as Error).message; }
}

// ---------- queue ----------

/** Keeps two in the queue (the one being worked on + the next): adds the newest episodes that have no transcript. */
export function topUp() {
  db().transaction((tx) => {
    const q = tx.select().from(Q).all();
    if (q.length >= 2) return;
    const busy = new Set([...q.map((x) => x.episodeId), ...tx.select({ e: T.episodeId }).from(T).all().map((x) => x.e)]);
    const next = tx.select().from(E).orderBy(desc(E.date)).all().filter((e) => !busy.has(e.id)).slice(0, 2 - q.length);
    let pos = Math.max(0, ...q.map((x) => x.position));
    for (const e of next) tx.insert(Q).values({ episodeId: e.id, position: ++pos, auto: true, addedAt: Date.now() }).run();
  });
}

/** speakerCount: how many people speak (jingles not counted). When given, the voices are sorted again into exactly that many once the text is done. */
export interface JobOptions { model?: string; vad?: string; speakers?: boolean; speakerCount?: number }
const parseJson = (s: string | null | undefined): unknown => { try { return s ? JSON.parse(s) : {}; } catch { return {}; } };
/** Only known options with valid values survive. */
export function cleanOptions(v: unknown): JobOptions {
  const a = (v ?? {}) as Record<string, unknown>;
  return {
    ...((MODELS as readonly string[]).includes(String(a.model)) && { model: String(a.model) }),
    ...((VAD_MODES as readonly string[]).includes(String(a.vad)) && { vad: String(a.vad) }),
    ...(typeof a.speakers === 'boolean' && { speakers: a.speakers }),
    ...(Number.isInteger(Number(a.speakerCount)) && Number(a.speakerCount) >= 1 && Number(a.speakerCount) <= 12 && { speakerCount: Number(a.speakerCount) }),
  };
}
/** How a transcript was made, for the screens (older ones did not record it). */
const usedOptions = (json: string | null) => { const o = cleanOptions(parseJson(json)); return { vad: o.vad ?? null, speakers: o.speakers ?? null }; };

/** `options` = settings for this episode only (model, vad, speakers), instead of the ones set on the screen. */
export function enqueue(u: User, episodeId: string, options?: unknown) {
  const o = cleanOptions(options);
  const d = db();
  if (!d.select().from(E).where(eq(E.id, episodeId)).get()) throw new HttpError(404, 'Epizóda nie je v archíve.');
  if (d.select().from(Q).where(eq(Q.episodeId, episodeId)).get()) throw new HttpError(400, 'Už je vo fronte.');
  const max = d.select({ m: sql<number>`coalesce(max(${Q.position}), 0)` }).from(Q).get()?.m ?? 0;
  d.insert(Q).values({ episodeId, position: max + 1, auto: false, addedBy: u.name, addedAt: Date.now(), options: Object.keys(o).length ? JSON.stringify(o) : null }).run();
}

/** Out of the queue. If it is the one being worked on, the worker is told to drop it at its next report. */
export function dequeue(episodeId: string) {
  const d = db();
  d.delete(Q).where(eq(Q.episodeId, episodeId)).run();
  d.delete(T).where(and(eq(T.episodeId, episodeId), eq(T.status, 'running'))).run();
  topUp();
}

/** New order of the waiting episodes; the ones being worked on stay in front. */
export function reorder(ids: string[]) {
  db().transaction((tx) => {
    const running = new Set(tx.select({ e: T.episodeId }).from(T).where(eq(T.status, 'running')).all().map((x) => x.e));
    const q = tx.select().from(Q).orderBy(asc(Q.position)).all();
    const waiting = q.filter((x) => !running.has(x.episodeId)).map((x) => x.episodeId);
    const order = [...ids.filter((id) => waiting.includes(id)), ...waiting.filter((id) => !ids.includes(id))];
    let pos = 0;
    for (const x of q.filter((y) => running.has(y.episodeId))) tx.update(Q).set({ position: ++pos }).where(eq(Q.episodeId, x.episodeId)).run();
    for (const id of order) tx.update(Q).set({ position: ++pos }).where(eq(Q.episodeId, id)).run();
  });
}

/** A transcript goes away (with its sentences); highlights stay, they belong to the episode. */
export function deleteTranscript(episodeId: string) {
  db().delete(T).where(eq(T.episodeId, episodeId)).run();
  db().delete(Q).where(eq(Q.episodeId, episodeId)).run();
  topUp();
}

// ---------- worker side ----------

export interface Job { jobId: number; episodeId: string; title: string; model: string; language: string; vad: string; speakers: boolean; audio: string }

export function claim(worker: string, info: { device?: string; threads?: number }): Job | null {
  noteWorker(worker, { device: String(info.device ?? 'cpu'), threads: Number(info.threads) || 0, state: 'idle' });
  if (isPaused()) return null;
  // A worker that asks for a job while "its" episode is still marked as running has died on it (out of memory, most
  // likely) and was restarted. It gets the episode again, but not forever: the third time the episode is given up.
  const died = db().select().from(T).where(and(eq(T.status, 'running'), eq(T.worker, worker))).get();
  if (died) {
    const key = `transcribe.crashes.${died.episodeId}`;
    const n = Number(getSetting(key, '0')) + 1;
    setSetting(key, String(n >= 3 ? 0 : n));
    if (n >= 3) {
      db().update(T).set({ status: 'failed', finishedAt: Date.now(), error: 'Worker na tejto epizóde trikrát spadol (pravdepodobne mu došla pamäť).' }).where(eq(T.id, died.id)).run();
      db().delete(Q).where(eq(Q.episodeId, died.episodeId)).run();
      pauseIfBroken();
      if (isPaused()) return null;
    }
  }
  topUp();
  const model = currentModel();
  const parallel = Math.max(1, Number(getSetting('transcribe.parallel', '1')) || 1);
  const now = Date.now();
  const job = db().transaction((tx): Job | null => {
    const running = tx.select().from(T).where(eq(T.status, 'running')).all();
    const mine = running.find((r) => r.worker === worker); // the worker restarted: the same episode again, from the start
    const alive = running.filter((r) => r.worker !== worker && now - r.updatedAt < LEASE_MS);
    let ep = mine?.episodeId;
    if (!ep) {
      if (alive.length >= parallel) return null;
      const busy = new Set(alive.map((r) => r.episodeId));
      ep = running.find((r) => !busy.has(r.episodeId))?.episodeId // someone's abandoned job first
        ?? tx.select().from(Q).orderBy(asc(Q.position)).all().find((x) => !busy.has(x.episodeId))?.episodeId;
    }
    if (!ep) return null;
    const e = tx.select().from(E).where(eq(E.id, ep)).get();
    if (!e) { tx.delete(Q).where(eq(Q.episodeId, ep)).run(); tx.delete(T).where(eq(T.episodeId, ep)).run(); return null; }
    tx.delete(T).where(eq(T.episodeId, ep)).run(); // an older transcript of it (or a half-done one) is replaced
    // this episode's own options (a re-run asked for with other settings) win over the settings of the screen
    const o = { model, vad: currentVad(), speakers: speakersOn(), ...cleanOptions(parseJson(tx.select().from(Q).where(eq(Q.episodeId, ep)).get()?.options)) };
    const t = tx.insert(T).values({ episodeId: ep, status: 'running', model: o.model, language: 'sk', options: JSON.stringify({ vad: o.vad, speakers: o.speakers, ...(o.speakerCount && { speakerCount: o.speakerCount }) }), durationSec: e.durationSec, worker, startedAt: now, updatedAt: now })
      .returning({ id: T.id }).get();
    return { jobId: t.id, episodeId: ep, title: e.title, model: o.model, language: 'sk', vad: o.vad, speakers: o.speakers, audio: `/api/transcribe/worker/audio/${encodeURIComponent(ep)}` };
  });
  if (job) noteWorker(worker, { state: 'working' });
  return job;
}

/** One sentence from the worker: s/e = start/end in ms, t = text, w = [[word, startMs, endMs, confidence 0..100], …] */
/** sp = the speaker (S1, S2 … in the order they first speak), when speaker detection ran */
export interface WorkerSentence { s: number; e: number; t: string; sp?: string | null; w: [string, number, number, number][] }
export interface Report {
  jobId: number; worker: string; state: 'progress' | 'done' | 'failed';
  /** index of the first sentence in this report: a repeated report (network retry) is recognised and not stored twice */
  fromIdx?: number; sentences?: WorkerSentence[];
  durationSec?: number; speechSec?: number; progressSec?: number; workSec?: number; language?: string; error?: string;
  /** what the worker is doing: speakers (finding who speaks when, before the text) | text | paused */
  phase?: string;
  /** how far that phase is, 0..100 (only the speakers phase reports it: the text has progressSec) */
  phasePct?: number;
  /** with done: the speaker of every sentence, in order (S1, S2 … or null) */
  speakers?: (string | null)[];
}

export const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const int = (v: unknown, min = 0) => Math.max(min, Math.round(Number(v) || 0));

export function report(b: Report): { cancel: boolean; pause: boolean } {
  const paused = isPaused();
  const out = db().transaction((tx) => {
    const t = tx.select().from(T).where(eq(T.id, Number(b.jobId))).get();
    if (!t || t.status !== 'running' || t.worker !== b.worker) return { cancel: true, pause: false };
    const have = tx.select({ n: sql<number>`count(*)` }).from(S).where(eq(S.transcriptId, t.id)).get()?.n ?? 0;
    let words = 0;
    (b.sentences ?? []).forEach((s, i) => {
      const idx = int(b.fromIdx) + i;
      if (idx < have || !s?.t) return;
      const w = Array.isArray(s.w) ? s.w : [];
      words += w.length;
      tx.insert(S).values({ transcriptId: t.id, idx, startMs: int(s.s), endMs: int(s.e), text: String(s.t), norm: normalize(String(s.t)), words: JSON.stringify(w), speaker: s.sp ? String(s.sp).slice(0, 16) : null })
        .onConflictDoNothing().run();
    });
    const now = Date.now();
    const durationSec = int(b.durationSec) || t.durationSec;
    const set = {
      updatedAt: now, durationSec, words: t.words + words,
      speechSec: b.speechSec != null ? int(b.speechSec) : t.speechSec,
      progressSec: Math.min(durationSec || Infinity, Math.max(t.progressSec, int(b.progressSec))),
      workSec: Math.max(t.workSec, int(b.workSec)),
      ...(b.language && { language: String(b.language).slice(0, 8) }),
    };
    if (b.state === 'done' && Array.isArray(b.speakers)) {
      b.speakers.forEach((sp, idx) => { if (sp) tx.update(S).set({ speaker: String(sp).slice(0, 16) }).where(and(eq(S.transcriptId, t.id), eq(S.idx, idx))).run(); });
    }
    if (b.state === 'done') tidySpeakers(tx, t.id); // the station's jingles are nobody of the episode: S0, and the people are numbered without them
    if (b.state === 'progress') { tx.update(T).set(set).where(eq(T.id, t.id)).run(); return { cancel: false, pause: paused }; }
    tx.update(T).set(b.state === 'done'
      ? { ...set, status: 'done', progressSec: durationSec, finishedAt: now, error: null }
      : { ...set, status: 'failed', finishedAt: now, error: String(b.error ?? 'neznáma chyba').slice(0, 2000) }).where(eq(T.id, t.id)).run();
    tx.delete(Q).where(eq(Q.episodeId, t.episodeId)).run();
    return { cancel: false, pause: paused };
  });
  noteWorker(b.worker, { state: b.state !== 'progress' ? 'idle' : out.pause ? 'paused' : b.phase === 'prepare' ? 'prepare' : 'working', pct: 0 });
  if (b.state === 'failed') pauseIfBroken();
  if (b.state === 'done') {
    const t = db().select({ e: T.episodeId, options: T.options }).from(T).where(eq(T.id, Number(b.jobId))).get();
    if (t) setSetting(`transcribe.crashes.${t.e}`, '0');
    // someone said how many people speak in it: the voices are sorted once more, into exactly that many
    const count = t && cleanOptions(parseJson(t.options)).speakerCount;
    if (t && count) queueRelabel(t.e, count, 'auto');
  }
  if (b.state !== 'progress') topUp();
  return out;
}

/** The audio of an episode, straight from the CMS (the service token, when one is configured). */
export async function episodeAudio(episodeId: string): Promise<Response> {
  const e = db().select().from(E).where(eq(E.id, episodeId)).get();
  if (!e) throw new HttpError(404, 'Epizóda nie je v archíve.');
  const token = process.env.CMS_STATS_TOKEN;
  const r = await diagFetch('cms', `${CMS_URL}/assets/${e.audioId}`, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
  if (!r.ok || !r.body) throw new HttpError(502, `Audio sa z CMS nepodarilo stiahnuť (${r.status}).`);
  const headers: Record<string, string> = { 'Content-Type': r.headers.get('content-type') ?? 'audio/mpeg' };
  const len = r.headers.get('content-length');
  if (len) headers['Content-Length'] = len;
  return new Response(r.body, { headers });
}

// ---------- what the screen shows ----------

const summary = (t: typeof T.$inferSelect) => ({
  status: t.status, model: t.model, ...usedOptions(t.options), durationSec: t.durationSec, speechSec: t.speechSec, progressSec: t.progressSec, workSec: t.workSec,
  words: t.words, revision: t.revision, worker: t.worker, error: t.error, startedAt: t.startedAt, finishedAt: t.finishedAt,
  /** stalled = running, but the worker has gone quiet */
  stalled: t.status === 'running' && Date.now() - t.updatedAt > LEASE_MS,
});

export function overview() {
  const d = db();
  if (d.select({ n: sql<number>`count(*)` }).from(E).get()?.n) topUp();
  const eps = d.select().from(E).orderBy(desc(E.date)).all();
  const ts = new Map(d.select().from(T).all().map((t) => [t.episodeId, t]));
  const queue = d.select().from(Q).orderBy(asc(Q.position)).all();
  const qPos = new Map(queue.map((x, i) => [x.episodeId, i]));
  const hl = new Map(d.select({ e: H.episodeId, n: sql<number>`count(*)` }).from(H).groupBy(H.episodeId).all().map((x) => [x.e, x.n]));
  // sentences someone corrected by hand: transcribing the episode again would throw them away, so the screen warns
  const edits = new Map(d.select({ t: S.transcriptId, n: sql<number>`count(*)` }).from(S).where(sql`${S.editedAt} is not null`).groupBy(S.transcriptId).all().map((x) => [x.t, x.n]));

  const done = [...ts.values()].filter((t) => t.status === 'done');
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const totalSec = sum(eps.map((e) => ts.get(e.id)?.durationSec || e.durationSec));
  const doneSec = sum(done.map((t) => t.durationSec));
  const workSec = sum(done.map((t) => t.workSec));
  const speechSec = sum(done.map((t) => t.speechSec));
  const active = [...ts.values()].filter((t) => t.status === 'running').sort((a, b) => a.startedAt - b.startedAt);
  // speed = audio seconds per second of work; the current job counts too, so the first number shows up early
  const curAudio = sum(active.map((t) => t.progressSec)), curWork = sum(active.map((t) => t.workSec));
  const speed = workSec + curWork > 60 ? (doneSec + curAudio) / (workSec + curWork) : null;
  const leftSec = Math.max(0, totalSec - doneSec - curAudio);

  return {
    paused: isPaused(), model: currentModel(), models: MODELS, vad: currentVad(), speakers: speakersOn(), workers: workers(), syncedAt: Number(getSetting('transcribe.syncedAt', '0')),
    stats: {
      episodes: eps.length, done: done.length, failed: [...ts.values()].filter((t) => t.status === 'failed').length,
      totalSec, doneSec, workSec, speechSec, speed, etaSec: speed ? Math.round(leftSec / speed) : null,
      words: sum(done.map((t) => t.words)), highlights: sum([...hl.values()]),
      /** transcribed episodes someone already went through looking for highlights */
      extracted: eps.filter((e) => e.highlightsAt && ts.get(e.id)?.status === 'done').length,
    },
    active: active.map((t) => {
      const e = eps.find((x) => x.id === t.episodeId);
      const last = d.select({ text: S.text, startMs: S.startMs }).from(S).where(eq(S.transcriptId, t.id)).orderBy(desc(S.idx)).limit(4).all().reverse();
      return { episodeId: t.episodeId, title: e?.title ?? t.episodeId, show: e?.showTitle ?? null, ...summary(t), last };
    }),
    queue: queue.map((x) => {
      const e = eps.find((y) => y.id === x.episodeId);
      return { episodeId: x.episodeId, title: e?.title ?? x.episodeId, show: e?.showTitle ?? null, durationSec: e?.durationSec ?? 0, auto: x.auto, addedBy: x.addedBy, running: ts.get(x.episodeId)?.status === 'running' };
    }),
    episodes: eps.map((e) => {
      const t = ts.get(e.id);
      return {
        id: e.id, title: e.title, show: e.showTitle, showSlug: e.showSlug, date: e.date, durationSec: t?.durationSec || e.durationSec, audioId: e.audioId,
        transcript: t ? summary(t) : null, queued: qPos.get(e.id) ?? null, highlights: hl.get(e.id) ?? 0, edits: t ? edits.get(t.id) ?? 0 : 0, extractedAt: e.highlightsAt, extractedBy: e.highlightsBy,
      };
    }),
  };
}

// ---------- reading transcripts ----------

export type Word = [string, number, number, number];
export interface Sentence { idx: number; startMs: number; endMs: number; text: string; words: Word[]; speaker: string | null; editedAt?: number | null; editedBy?: string | null }

const parseWords = (json: string): Word[] => { try { return JSON.parse(json) as Word[]; } catch { return []; } };

export function loadTranscript(episodeId: string, range?: { fromMs?: number; toMs?: number }) {
  const d = db();
  const episode = d.select().from(E).where(eq(E.id, episodeId)).get();
  const t = d.select().from(T).where(eq(T.episodeId, episodeId)).get();
  if (!episode && !t) throw new HttpError(404, 'Epizóda nie je v archíve.');
  const where = [eq(S.transcriptId, t?.id ?? -1)];
  if (range?.fromMs != null) where.push(gte(S.endMs, range.fromMs));
  if (range?.toMs != null) where.push(lte(S.startMs, range.toMs));
  const sentences: Sentence[] = t ? d.select().from(S).where(and(...where)).orderBy(asc(S.idx)).all()
    .map((s) => ({ idx: s.idx, startMs: s.startMs, endMs: s.endMs, text: s.text, words: parseWords(s.words), speaker: s.speaker, editedAt: s.editedAt, editedBy: s.editedBy })) : [];
  return {
    episode: { id: episodeId, title: episode?.title ?? episodeId, show: episode?.showTitle ?? null, showSlug: episode?.showSlug ?? null, date: episode?.date ?? null, audioId: episode?.audioId ?? null, durationSec: t?.durationSec || episode?.durationSec || 0, extractedAt: episode?.highlightsAt ?? null, extractedBy: episode?.highlightsBy ?? null },
    transcript: t ? summary(t) : null,
    queued: !!d.select().from(Q).where(eq(Q.episodeId, episodeId)).get(),
    speakerNames: speakerNames(episodeId),
    sentences,
    highlights: listHighlights(episodeId),
  };
}

/** Sentences that contain every word of `q` (case and diacritics do not matter), newest episodes first. */
export function searchSentences(q: string, o: { episodeId?: string; limit?: number } = {}) {
  const terms = normalize(q).split(/\s+/).filter(Boolean).slice(0, 8);
  if (!terms.length) return [];
  const where = terms.map((t) => like(S.norm, `%${t.replace(/[%_]/g, '')}%`));
  if (o.episodeId) where.push(eq(T.episodeId, o.episodeId));
  return db().select({ episodeId: T.episodeId, title: E.title, show: E.showTitle, date: E.date, idx: S.idx, startMs: S.startMs, endMs: S.endMs, text: S.text })
    .from(S).innerJoin(T, eq(S.transcriptId, T.id)).leftJoin(E, eq(E.id, T.episodeId))
    .where(and(...where)).orderBy(desc(E.date), asc(S.idx)).limit(Math.max(1, Math.min(200, o.limit ?? 50))).all();
}

// ---------- highlights ----------

export function listHighlights(episodeId?: string) {
  const d = db();
  const rows = episodeId
    ? d.select().from(H).where(eq(H.episodeId, episodeId)).orderBy(asc(H.startMs)).all()
    : d.select().from(H).orderBy(desc(H.createdAt)).all();
  const eps = new Map(d.select({ id: E.id, title: E.title, show: E.showTitle }).from(E).all().map((e) => [e.id, e]));
  return rows.map((h) => ({ ...h, tags: parseTags(h.tags), title: eps.get(h.episodeId)?.title ?? h.episodeId, show: eps.get(h.episodeId)?.show ?? null }));
}

const parseTags = (json: string): string[] => { try { const v = JSON.parse(json); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };
/** lowercase, trimmed, no duplicates, at most 12 */
const cleanTags = (v: unknown): string[] => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map((t) => String(t).trim().toLowerCase().replace(/^#/, '')).filter(Boolean))].slice(0, 12);

/** State, tags, kind or note of a highlight. The state is the team's workflow, so anyone with access may move it. */
export function updateHighlight(u: User, id: number, a: { status?: string; tags?: unknown; kind?: string; note?: string | null }) {
  const h = db().select().from(H).where(eq(H.id, id)).get();
  if (!h) throw new HttpError(404, 'Highlight neexistuje.');
  if ((a.kind !== undefined || a.note !== undefined) && !canEdit(u, h.createdBy)) throw new HttpError(403, 'Druh a poznámku mení ten, kto highlight pridal.');
  if (a.status !== undefined && !(HIGHLIGHT_STATES as readonly string[]).includes(a.status)) throw new HttpError(400, `status: ${HIGHLIGHT_STATES.join(' | ')}`);
  if (a.kind !== undefined && !(HIGHLIGHT_KINDS as readonly string[]).includes(a.kind)) throw new HttpError(400, `kind: ${HIGHLIGHT_KINDS.join(' | ')}`);
  db().update(H).set({
    ...(a.status !== undefined && { status: a.status as HighlightState }),
    ...(a.tags !== undefined && { tags: JSON.stringify(cleanTags(a.tags)) }),
    ...(a.kind !== undefined && { kind: a.kind as HighlightKind }),
    ...(a.note !== undefined && { note: a.note ? String(a.note).slice(0, 1000) : null }),
  }).where(eq(H.id, id)).run();
  return listHighlights(h.episodeId).find((x) => x.id === id)!;
}

export function addHighlight(u: User, a: { episodeId: string; startMs: number; endMs: number; text?: string; kind?: string; note?: string; tags?: unknown }) {
  const episodeId = String(a.episodeId ?? '');
  const startMs = int(a.startMs), endMs = int(a.endMs);
  if (!episodeId || endMs <= startMs) throw new HttpError(400, 'Treba epizódu a čas od–do (v ms), koniec po začiatku.');
  let text = String(a.text ?? '').trim();
  if (!text) { // the words spoken in that range
    const { sentences } = loadTranscript(episodeId, { fromMs: startMs, toMs: endMs });
    text = sentences.flatMap((s) => s.words.length ? s.words.filter((w) => w[2] > startMs && w[1] < endMs).map((w) => w[0]) : [s.text]).join(' ').replace(/\s+/g, ' ').trim();
  }
  if (!text) throw new HttpError(400, 'V tom čase nie je žiadny text.');
  const kind = (HIGHLIGHT_KINDS as readonly string[]).includes(String(a.kind)) ? (a.kind as HighlightKind) : 'quote';
  const h = db().insert(H).values({ episodeId, startMs, endMs, text, kind, tags: JSON.stringify(cleanTags(a.tags ?? [])), note: a.note ? String(a.note).slice(0, 1000) : null, createdBy: u.id, createdByName: u.name, createdAt: Date.now() }).returning().get();
  return { ...h, tags: parseTags(h.tags) };
}

export function deleteHighlight(u: User, id: number) {
  const h = db().select().from(H).where(eq(H.id, id)).get();
  if (!h) throw new HttpError(404, 'Highlight neexistuje.');
  if (!canEdit(u, h.createdBy)) throw new HttpError(403, 'Tento highlight pridal niekto iný.');
  db().delete(H).where(eq(H.id, id)).run();
}

/** Worker endpoints: a shared token. TRANSCRIBE_TOKEN for workers outside this host, otherwise the stack's SCHEDULER_TOKEN. */
export function requireWorker(req: Request) {
  const got = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const ok = [process.env.TRANSCRIBE_TOKEN, process.env.SCHEDULER_TOKEN].filter(Boolean);
  if (!got || !ok.includes(got)) throw new HttpError(401, 'bad token');
}

/** "The search for highlights in this episode is finished" (or not, with done = false), so nobody goes through it twice. */
export function markExtracted(u: User, episodeId: string, done = true) {
  const r = db().update(E).set({ highlightsAt: done ? Date.now() : null, highlightsBy: done ? u.name : null }).where(eq(E.id, episodeId)).run();
  if (!r.changes) throw new HttpError(404, 'Epizóda nie je v archíve.');
  return { episodeId, extracted: done };
}

/** Forgets every failed attempt, so those episodes are picked up again like any untranscribed one. */
export function retryFailed() {
  db().delete(T).where(eq(T.status, 'failed')).run();
  topUp();
}

// ---------- speakers ----------
// The worker only knows voices as S1, S2 … (per episode, in the order they first speak). People give them names here.

export function speakerNames(episodeId: string): Record<string, string> {
  // S0 is the station's jingle (see transcriptEdit.ts), in every episode
  try { return { S0: 'Jingel', ...JSON.parse(getSetting(`transcribe.speakers.${episodeId}`, '{}')) as Record<string, string> }; } catch { return { S0: 'Jingel' }; }
}

/** An empty name takes the name away again. */
export function nameSpeaker(episodeId: string, speaker: string, name: string) {
  if (!/^S\d{1,3}$/.test(speaker)) throw new HttpError(400, 'Rečník má tvar S1, S2 …');
  const all = speakerNames(episodeId);
  const clean = name.trim().slice(0, 60);
  if (clean) all[speaker] = clean; else delete all[speaker];
  setSetting(`transcribe.speakers.${episodeId}`, JSON.stringify(all));
  return all;
}

/** Puts several episodes into the queue at once, e.g. to transcribe them again with other settings. Already queued ones are skipped. */
export function enqueueMany(u: User, episodeIds: string[], options?: unknown) {
  const queued: string[] = [], skipped: { episodeId: string; why: string }[] = [];
  for (const id of [...new Set(episodeIds.map(String))].slice(0, 200)) {
    try { enqueue(u, id, options); queued.push(id); } catch (e) { skipped.push({ episodeId: id, why: (e as Error).message }); }
  }
  return { queued, skipped, options: cleanOptions(options) };
}

/** Per transcript: when its first sentence starts, how many sentences and how many different speakers it has. */
export function sentenceShapes() {
  return db().select({
    episodeId: T.episodeId, firstMs: sql<number>`min(${S.startMs})`, sentences: sql<number>`count(*)`, speakers: sql<number>`count(distinct ${S.speaker})`,
  }).from(S).innerJoin(T, eq(S.transcriptId, T.id)).groupBy(T.episodeId).all();
}

/** Three failures in a row are not three bad episodes, the worker itself is broken: stop before the whole archive fails. */
function pauseIfBroken() {
  const last = db().select({ s: T.status }).from(T).where(inArray(T.status, ['done', 'failed'])).orderBy(desc(T.finishedAt)).limit(3).all();
  if (last.length === 3 && last.every((x) => x.s === 'failed')) setSetting('transcribe.paused', '1');
}

/** Every highlight of one episode goes away (the episode is then no longer marked as gone through). */
export function deleteHighlights(episodeId: string) {
  const n = db().delete(H).where(eq(H.episodeId, episodeId)).run().changes;
  db().update(E).set({ highlightsAt: null, highlightsBy: null }).where(eq(E.id, episodeId)).run();
  return n;
}

/** As if the episode had never been touched: transcript, highlights, speaker names, queue entry and marks all go. */
export function resetEpisode(episodeId: string) {
  const d = db();
  d.delete(T).where(eq(T.episodeId, episodeId)).run();
  d.delete(Q).where(eq(Q.episodeId, episodeId)).run();
  d.delete(H).where(eq(H.episodeId, episodeId)).run();
  d.delete(schema.settings).where(inArray(schema.settings.key, [`transcribe.speakers.${episodeId}`, `transcribe.crashes.${episodeId}`])).run();
  d.update(E).set({ highlightsAt: null, highlightsBy: null }).where(eq(E.id, episodeId)).run();
  topUp();
}
