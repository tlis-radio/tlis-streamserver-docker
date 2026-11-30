// The rules for the times of words in a corrected transcript. No database here, so they can be checked on their own:
//   node scripts/check-word-timing.ts
import type { Word } from './transcribe';

/** A correction that breaks the rules; the message is written for whoever (an agent) sent it. */
export class BadEdit extends Error {}

const int = (v: unknown) => Math.round(Number(v));

/** [[text, startMs, endMs, confidence?], …] as an agent sends it → clean words in time order. */
export function cleanWords(input: unknown): Word[] {
  if (!Array.isArray(input) || !input.length) throw new BadEdit('words: a non-empty list of [text, startMs, endMs] (confidence 0..100 optional)');
  const out = input.map((w, i): Word => {
    if (!Array.isArray(w)) throw new BadEdit(`words[${i}] must be [text, startMs, endMs]`);
    const text = String(w[0] ?? '').trim(), start = int(w[1]), end = int(w[2]);
    if (!text || /\s/.test(text)) throw new BadEdit(`words[${i}]: one word without spaces, got "${w[0]}"`);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) throw new BadEdit(`words[${i}] ("${text}"): startMs and endMs in milliseconds, end after start`);
    const conf = w[3] == null ? 100 : Math.max(0, Math.min(100, int(w[3]) || 0));
    return [text, start, end, conf];
  });
  for (let i = 1; i < out.length; i++) if (out[i][1] < out[i - 1][2]) throw new BadEdit(`words must be in time order and must not overlap: "${out[i][0]}" starts before "${out[i - 1][0]}" ends`);
  return out;
}

/**
 * The one rule for words that come without their own times: they share a given stretch of time in proportion to
 * their length (letters + 1), in order, touching each other, and get confidence 0 = "time estimated".
 * Nothing outside that stretch moves.
 */
export function spread(text: string, startMs: number, endMs: number): Word[] {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) throw new BadEdit('text must not be empty');
  if (endMs - startMs < parts.length) throw new BadEdit(`${parts.length} words do not fit into ${endMs - startMs} ms`);
  const total = parts.reduce((n, p) => n + p.length + 1, 0), span = endMs - startMs;
  let at = 0;
  return parts.map((p): Word => {
    const a = startMs + Math.round((at / total) * span);
    at += p.length + 1;
    return [p, a, Math.max(a + 1, startMs + Math.round((at / total) * span)), 0];
  });
}

/** Timed words must stay inside the stretch they are allowed to use: they may not push into their neighbours. */
export function mustFit(words: Word[], lo: number, hi: number, what: string) {
  if (!words.length) return;
  const first = words[0][1], last = Math.max(...words.map((w) => w[2]));
  if (first < lo || last > hi) {
    throw new BadEdit(`the new words run ${first}–${last} ms but ${what} leaves only ${lo}–${hi} ms: keep them inside, the words around them do not move`);
  }
}

