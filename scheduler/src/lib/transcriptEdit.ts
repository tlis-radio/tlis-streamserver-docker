// Corrections of a finished transcript: fix the words of a sentence, change who says it, split it, join it with the
// next ones, add a sentence whisper missed, remove one it invented.
//
// Every word keeps its own start and end, because subtitles are cut word by word. So a correction either brings the
// timed words itself, or changes only text: then the times that are there are reused (same number of words: each new
// word takes the time of the old one in its place; a different number: the words share the sentence's span by length,
// and get confidence 0 so it is visible that their times are estimated).
//
// Sentences are addressed by `idx`. An edit that adds or removes sentences renumbers them by time, so read the
// transcript again before the next edit. Every edit raises the transcript's `revision`: open screens reload on it.
import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import { db, schema } from '@/db';
import { HttpError, type User } from './auth';
import { normalize, type Word } from './transcribe';
import * as rules from './wordTiming';
import { BadEdit } from './wordTiming';

const T = schema.transcripts, S = schema.transcriptSentences;
type Tx = Parameters<Parameters<ReturnType<typeof db>['transaction']>[0]>[0];
type Row = typeof S.$inferSelect;

const SPEAKER = /^S\d{1,3}$/;
const int = (v: unknown) => Math.round(Number(v));

function transcriptOf(episodeId: string) {
  const t = db().select().from(T).where(eq(T.episodeId, String(episodeId))).get();
  if (!t) throw new HttpError(404, 'This episode has no transcript.');
  if (t.status === 'running') throw new HttpError(409, 'This episode is being transcribed right now; correct it when it is done.');
  return t;
}
function sentence(tx: Tx, transcriptId: number, idx: unknown): Row {
  const s = tx.select().from(S).where(and(eq(S.transcriptId, transcriptId), eq(S.idx, int(idx)))).get();
  if (!s) throw new HttpError(404, `no sentence with idx ${idx}; sentences are renumbered after an insert, split, merge or delete, read the transcript again`);
  return s;
}
const wordsOf = (s: Row): Word[] => { try { return JSON.parse(s.words) as Word[]; } catch { return []; } };
const textOf = (words: Word[]) => words.map((w) => w[0]).join(' ').replace(/\s+/g, ' ').trim();

// the timing rules live in wordTiming.ts; here their complaints become answers to the caller
const strict = <R>(fn: () => R): R => { try { return fn(); } catch (e) { if (e instanceof BadEdit) throw new HttpError(400, e.message); throw e; } };
const cleanWords = (input: unknown) => strict(() => rules.cleanWords(input));
const spread = (text: string, startMs: number, endMs: number) => strict(() => rules.spread(text, startMs, endMs));
const mustFit = (words: Word[], lo: number, hi: number, what: string) => strict(() => rules.mustFit(words, lo, hi, what));

const speakerOf = (v: unknown): string | null => {
  if (v === null || v === '') return null;
  const s = String(v).toUpperCase();
  if (!SPEAKER.test(s)) throw new HttpError(400, 'speaker: S1, S2 … (the labels in the transcript), or null for none. Names are given with name_transcript_speaker.');
  return s;
};

// ---------- the station's jingles ----------
// Every podcast starts with "Počúvaš podcast Rádia TLIS, www.tlis.sk" and ends with "Ďalšie informácie a podcasty nájdeš
// na www.tlis.sk". That recorded voice is nobody of the episode: it gets the speaker S0 ("Jingel"), is left out when
// the voices are sorted, and is not counted when someone says how many people speak.
export const JINGLE = 'S0';
const bare = (w: string) => normalize(w).replace(/[^a-z0-9]/g, '');
const SITE = ['www', 'tlis', 'tliz', 'sk', 'tlissk', 'wwwtlis', 'wwwtlissk'];
const JINGLES: { head: string[]; name: boolean; tail: Set<string> }[] = [
  // name: the next word is the station's name, however whisper spelt it
  { head: ['pocuvas', 'podcast', 'radia'], name: true, tail: new Set(SITE) },
  { head: ['dalsie', 'informacie', 'a', 'podcasty'], name: false, tail: new Set(['najdes', 'na', ...SITE]) },
];

/** Where the jingles are in a run of words: [from, to) positions. */
export function jingleSpans(words: string[]): [number, number][] {
  const c = words.map(bare), out: [number, number][] = [];
  for (let i = 0; i < c.length; i++) {
    const j = JINGLES.find((x) => x.head.every((h, k) => c[i + k] === h));
    if (!j) continue;
    let end = Math.min(c.length, i + j.head.length + (j.name ? 1 : 0));
    while (end < c.length && j.tail.has(c[end])) end++;
    out.push([i, end]);
    i = end - 1;
  }
  return out;
}

/**
 * Makes every jingle a sentence of its own with the speaker S0 (whisper often glues it to the host's first words).
 * Returns how many there are. The caller settles the transcript afterwards.
 */
export function isolateJingles(tx: Tx, transcriptId: number): number {
  const rows = tx.select().from(S).where(eq(S.transcriptId, transcriptId)).orderBy(asc(S.idx)).all();
  let top = Math.max(-1, ...rows.map((r) => r.idx)), found = 0;
  for (const s of rows) {
    const words = wordsOf(s);
    const spans = jingleSpans(words.map((w) => w[0]));
    if (!spans.length) continue;
    const cuts = [...new Set([0, ...spans.flat(), words.length])].sort((a, b) => a - b);
    const parts = cuts.slice(0, -1).map((a, k) => ({ words: words.slice(a, cuts[k + 1]), jingle: spans.some(([from]) => from === a) })).filter((p) => p.words.length);
    found += parts.filter((p) => p.jingle).length;
    parts.forEach((p, k) => {
      const speaker = p.jingle ? JINGLE : s.speaker === JINGLE ? null : s.speaker;
      if (k === 0) tx.update(S).set({ ...(parts.length > 1 && fromWords(p.words)), speaker }).where(eq(S.id, s.id)).run();
      else tx.insert(S).values({ transcriptId, idx: ++top, ...fromWords(p.words), speaker, editedAt: s.editedAt, editedBy: s.editedBy }).run();
    });
  }
  return found;
}

/** Sentences in time order get idx 0, 1, 2 … again, and the transcript's counters and revision follow. */
export function settle(tx: Tx, transcriptId: number) {
  const rows = tx.select({ id: S.id, idx: S.idx, startMs: S.startMs }).from(S).where(eq(S.transcriptId, transcriptId)).orderBy(asc(S.startMs), asc(S.idx)).all();
  if (rows.some((r, i) => r.idx !== i)) {
    // (transcript, idx) is unique: move everything out of the way first
    tx.update(S).set({ idx: sql`${S.idx} + 1000000` }).where(eq(S.transcriptId, transcriptId)).run();
    rows.forEach((r, i) => tx.update(S).set({ idx: i }).where(eq(S.id, r.id)).run());
  }
  const words = tx.select({ w: S.words }).from(S).where(eq(S.transcriptId, transcriptId)).all()
    .reduce((n, r) => { try { return n + (JSON.parse(r.w) as unknown[]).length; } catch { return n; } }, 0);
  tx.update(T).set({ words, revision: sql`${T.revision} + 1` }).where(eq(T.id, transcriptId)).run();
}

const view = (s: Row) => ({ idx: s.idx, startMs: s.startMs, endMs: s.endMs, speaker: s.speaker, text: s.text, words: wordsOf(s) });
const stamp = (u: User) => ({ editedAt: Date.now(), editedBy: u.name });
/** the row of a sentence from its words */
const fromWords = (words: Word[]) => ({ startMs: words[0][1], endMs: Math.max(...words.map((w) => w[2])), text: textOf(words), norm: normalize(textOf(words)), words: JSON.stringify(words) });
const after = (tx: Tx, transcriptId: number, ids: number[]) => {
  settle(tx, transcriptId);
  return ids.map((id) => view(tx.select().from(S).where(eq(S.id, id)).get()!));
};

/** The free time around sentence `s`: from the end of the sentence before it to the start of the one after it. */
function room(tx: Tx, s: Row) {
  const prev = tx.select({ e: S.endMs }).from(S).where(and(eq(S.transcriptId, s.transcriptId), eq(S.idx, s.idx - 1))).get();
  const next = tx.select({ b: S.startMs }).from(S).where(and(eq(S.transcriptId, s.transcriptId), eq(S.idx, s.idx + 1))).get();
  return { lo: Math.min(s.startMs, prev?.e ?? 0), hi: Math.max(s.endMs, next?.b ?? Number.MAX_SAFE_INTEGER) };
}

/**
 * Correct one sentence: its speaker, its text, or all of its words.
 *   text   only spelling: it must have exactly as many words as the sentence has now, and every word keeps its time.
 *          (More or fewer words: use replaceWords on the part that changes, so the rest keeps its times.)
 *   words  all words anew, each with its time, inside the room this sentence has between its neighbours.
 */
export function updateSentence(u: User, a: { episodeId: string; idx: number; text?: string; words?: unknown; speaker?: unknown }) {
  const t = transcriptOf(a.episodeId);
  return db().transaction((tx) => {
    const s = sentence(tx, t.id, a.idx);
    let words = wordsOf(s);
    if (a.words !== undefined) {
      words = cleanWords(a.words);
      const r = room(tx, s);
      mustFit(words, r.lo, r.hi, 'the space between the neighbouring sentences');
    } else if (a.text !== undefined) {
      const parts = String(a.text).trim().split(/\s+/).filter(Boolean);
      if (parts.length !== words.length) {
        throw new HttpError(400, `text may only change spelling: this sentence has ${words.length} words, the text has ${parts.length}. `
          + 'To add or remove words use replace_transcript_words on just the words that change (the others keep their times), or send words with times.');
      }
      words = parts.map((p, i): Word => [p, words[i][1], words[i][2], words[i][3]]);
    } else if (a.speaker === undefined) throw new HttpError(400, 'nothing to change: give words, text or speaker');
    tx.update(S).set({ ...fromWords(words), ...(a.speaker !== undefined && { speaker: speakerOf(a.speaker) }), ...stamp(u) }).where(eq(S.id, s.id)).run();
    return after(tx, t.id, [s.id])[0];
  });
}

/**
 * Replace the words at positions from..to of a sentence (counted from 0, both included). The words before and after
 * them never move; the new ones live in the time the old ones had:
 *   text   the replaced stretch (start of word `from` … end of word `to`) is shared by the new words in proportion
 *          to their length, confidence 0. Same number of words: each simply keeps the time of the word it replaces.
 *   words  timed words, which must lie between the end of the word before `from` and the start of the word after `to`.
 *   an empty text / empty words removes the words.
 */
export function replaceWords(u: User, a: { episodeId: string; idx: number; from: number; to: number; words?: unknown; text?: string }) {
  const t = transcriptOf(a.episodeId);
  return db().transaction((tx) => {
    const s = sentence(tx, t.id, a.idx);
    const old = wordsOf(s), from = int(a.from), to = int(a.to);
    if (!(from >= 0 && to >= from && to < old.length)) throw new HttpError(400, `from..to must be word positions 0..${old.length - 1} of this sentence`);
    let put: Word[];
    if (a.words !== undefined) {
      put = Array.isArray(a.words) && a.words.length === 0 ? [] : cleanWords(a.words);
      const r = room(tx, s);
      mustFit(put, from > 0 ? old[from - 1][2] : r.lo, to < old.length - 1 ? old[to + 1][1] : r.hi, 'the gap between the words around them');
    } else if (a.text !== undefined) {
      const parts = String(a.text).trim().split(/\s+/).filter(Boolean);
      put = parts.length === 0 ? []
        : parts.length === to - from + 1 ? parts.map((p, i): Word => [p, old[from + i][1], old[from + i][2], old[from + i][3]])
          : spread(parts.join(' '), old[from][1], old[to][2]);
    } else throw new HttpError(400, 'give text or words for the replacement');
    const words = [...old.slice(0, from), ...put, ...old.slice(to + 1)];
    if (!words.length) throw new HttpError(400, 'that would leave the sentence empty; use delete_transcript_sentences');
    tx.update(S).set({ ...fromWords(words), ...stamp(u) }).where(eq(S.id, s.id)).run();
    return after(tx, t.id, [s.id])[0];
  });
}

/** One speaker for a run of sentences (fromIdx..toIdx, both included). */
export function setSpeaker(u: User, a: { episodeId: string; fromIdx: number; toIdx?: number; speaker: unknown }) {
  const t = transcriptOf(a.episodeId);
  const from = int(a.fromIdx), to = a.toIdx === undefined ? from : int(a.toIdx);
  if (!(from >= 0 && to >= from)) throw new HttpError(400, 'fromIdx..toIdx: sentence numbers, toIdx not before fromIdx');
  const speaker = speakerOf(a.speaker);
  return db().transaction((tx) => {
    const n = tx.update(S).set({ speaker, ...stamp(u) }).where(and(eq(S.transcriptId, t.id), gte(S.idx, from), lte(S.idx, to))).run().changes;
    if (!n) throw new HttpError(404, 'no sentences in that range');
    settle(tx, t.id);
    return { changed: n, speaker };
  });
}

/** A sentence whisper missed. It lands where its time puts it. */
export function insertSentence(u: User, a: { episodeId: string; words?: unknown; text?: string; startMs?: number; endMs?: number; speaker?: unknown }) {
  const t = transcriptOf(a.episodeId);
  let words: Word[];
  if (a.words !== undefined) words = cleanWords(a.words);
  else {
    const start = int(a.startMs), end = int(a.endMs);
    if (!a.text || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new HttpError(400, 'give words ([[text, startMs, endMs], …]), or text with startMs and endMs');
    words = spread(String(a.text), start, end);
  }
  return db().transaction((tx) => {
    // it may only use time nobody else has: an overlap would put two sentences on the same words
    const a0 = words[0][1], a1 = Math.max(...words.map((w) => w[2]));
    const clash = tx.select({ idx: S.idx, b: S.startMs, e: S.endMs }).from(S).where(and(eq(S.transcriptId, t.id), lte(S.startMs, a1 - 1), gte(S.endMs, a0 + 1))).get();
    if (clash) throw new HttpError(400, `${a0}–${a1} ms overlaps sentence ${clash.idx} (${clash.b}–${clash.e} ms): put the words into the gap, or correct that sentence instead`);
    const top = tx.select({ m: sql<number>`coalesce(max(${S.idx}), -1)` }).from(S).where(eq(S.transcriptId, t.id)).get()?.m ?? -1;
    const row = tx.insert(S).values({ transcriptId: t.id, idx: top + 1, ...fromWords(words), speaker: a.speaker === undefined ? null : speakerOf(a.speaker), ...stamp(u) }).returning({ id: S.id }).get();
    return after(tx, t.id, [row.id])[0];
  });
}

/** Sentences fromIdx..toIdx (both included) go away. */
export function deleteSentences(_u: User, a: { episodeId: string; fromIdx: number; toIdx?: number }) {
  const t = transcriptOf(a.episodeId);
  const from = int(a.fromIdx), to = a.toIdx === undefined ? from : int(a.toIdx);
  if (!(from >= 0 && to >= from)) throw new HttpError(400, 'fromIdx..toIdx: sentence numbers, toIdx not before fromIdx');
  if (to - from >= 200) throw new HttpError(400, 'at most 200 sentences at once');
  return db().transaction((tx) => {
    const n = tx.delete(S).where(and(eq(S.transcriptId, t.id), gte(S.idx, from), lte(S.idx, to))).run().changes;
    if (!n) throw new HttpError(404, 'no sentences in that range');
    settle(tx, t.id);
    return { deleted: n, note: 'the sentences after them were renumbered' };
  });
}

/** One sentence becomes two, cut before the word at position `atWord` (counted from 0). The second can get another speaker. */
export function splitSentence(u: User, a: { episodeId: string; idx: number; atWord: number; speaker?: unknown }) {
  const t = transcriptOf(a.episodeId);
  return db().transaction((tx) => {
    const s = sentence(tx, t.id, a.idx);
    const words = wordsOf(s), at = int(a.atWord);
    if (!(at >= 1 && at < words.length)) throw new HttpError(400, `atWord must be 1..${words.length - 1}: the position of the first word of the second sentence`);
    const top = tx.select({ m: sql<number>`coalesce(max(${S.idx}), -1)` }).from(S).where(eq(S.transcriptId, t.id)).get()?.m ?? -1;
    tx.update(S).set({ ...fromWords(words.slice(0, at)), ...stamp(u) }).where(eq(S.id, s.id)).run();
    const second = tx.insert(S).values({ transcriptId: t.id, idx: top + 1, ...fromWords(words.slice(at)), speaker: a.speaker === undefined ? s.speaker : speakerOf(a.speaker), ...stamp(u) }).returning({ id: S.id }).get();
    return after(tx, t.id, [s.id, second.id]);
  });
}

/** Sentences fromIdx..toIdx (both included) become one, with the speaker of the first. */
export function mergeSentences(u: User, a: { episodeId: string; fromIdx: number; toIdx: number }) {
  const t = transcriptOf(a.episodeId);
  const from = int(a.fromIdx), to = int(a.toIdx);
  if (!(from >= 0 && to > from)) throw new HttpError(400, 'fromIdx..toIdx: at least two sentences');
  if (to - from >= 20) throw new HttpError(400, 'at most 20 sentences into one');
  return db().transaction((tx) => {
    const rows = tx.select().from(S).where(and(eq(S.transcriptId, t.id), gte(S.idx, from), lte(S.idx, to))).orderBy(asc(S.idx)).all();
    if (rows.length !== to - from + 1) throw new HttpError(404, 'some sentences in that range do not exist');
    const words = rows.flatMap(wordsOf).sort((x, y) => x[1] - y[1]);
    if (!words.length) throw new HttpError(400, 'these sentences have no words');
    tx.update(S).set({ ...fromWords(words), ...stamp(u) }).where(eq(S.id, rows[0].id)).run();
    for (const r of rows.slice(1)) tx.delete(S).where(eq(S.id, r.id)).run();
    return after(tx, t.id, [rows[0].id])[0];
  });
}

/** What an open screen asks every few seconds: has anything changed? */
export function transcriptHead(episodeId: string) {
  const t = db().select({ status: T.status, revision: T.revision, progressSec: T.progressSec, words: T.words }).from(T).where(eq(T.episodeId, String(episodeId))).get();
  return t ?? { status: 'none', revision: 0, progressSec: 0, words: 0 };
}

/** Naming a speaker also has to wake the open screens. */
export function bumpRevision(episodeId: string) {
  db().update(T).set({ revision: sql`${T.revision} + 1` }).where(eq(T.episodeId, String(episodeId))).run();
}

/** The screen's own correction: one word, spelling only (no spaces), its time untouched. */
export function fixWord(u: User, a: { episodeId: string; idx: number; word: number; text: string }) {
  const text = String(a.text ?? '').trim();
  if (!text || /\s/.test(text)) throw new HttpError(400, 'Oprava je jedno slovo bez medzier. Pridávanie slov by rozhodilo časy; to vie len agent cez MCP.');
  return replaceWords(u, { episodeId: a.episodeId, idx: a.idx, from: a.word, to: a.word, text });
}
