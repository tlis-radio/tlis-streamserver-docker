// The project document: everything a clip is. The editor changes it, the curator stores it (/api/clips), the
// templates (src/remotion) draw it. Times are milliseconds from the start of the CLIP, not of the episode, except
// `source`, which says which part of the episode the clip is.
//
// Captions are a copy: they are made once from the transcript and then belong to the project. Nothing done here is
// ever written back to the transcript.

export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;
export const MAX_MS = 120_000;
export const MIN_CAPTION_MS = 200;

/** [text, startMs, endMs] in clip time */
export type Word = [string, number, number];
export interface Caption { id: string; start: number; end: number; text: string; speaker: string | null; words: Word[] }

export const TEMPLATE_IDS = ['eter', 'vlna', 'citat'] as const;
export type TemplateId = typeof TEMPLATE_IDS[number];

export interface ClipDoc {
  v: 1;
  template: TemplateId;
  /** big line at the top of the video (empty = none) */
  headline: string;
  /** the post's description: only shown in the Instagram preview, and there to be copied when posting */
  description: string;
  episode: { id: string; title: string; show: string | null };
  /** which part of the episode, in episode time */
  source: { from: number; to: number };
  /** S1 → "Kordo": the names the captions show above the text */
  speakers: Record<string, string>;
  captions: Caption[];
}

export const durationMs = (d: ClipDoc) => Math.max(1, d.source.to - d.source.from);
export const durationFrames = (d: ClipDoc) => Math.max(1, Math.round((durationMs(d) / 1000) * FPS));

let seq = 0;
export const uid = () => `c${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const tokenize = (text: string) => text.trim().split(/\s+/).filter(Boolean);

/** Words spread over a stretch of time by their length: used when the text has no timing of its own. */
export function spread(tokens: string[], start: number, end: number): Word[] {
  const total = tokens.reduce((n, t) => n + t.length + 1, 0) || 1;
  let at = start;
  return tokens.map((t) => {
    const len = ((end - start) * (t.length + 1)) / total;
    const w: Word = [t, Math.round(at), Math.round(at + len)];
    at += len;
    return w;
  });
}

/** New text for a caption. The same number of words keeps every word's time (a spelling fix); otherwise they are spread again. */
export function withText(c: Caption, text: string): Caption {
  const tokens = tokenize(text);
  const words = tokens.length === c.words.length ? c.words.map((w, i) => [tokens[i], w[1], w[2]] as Word) : spread(tokens, c.start, c.end);
  return { ...c, text, words };
}

export function moved(c: Caption, start: number): Caption {
  const d = Math.round(start) - c.start;
  return d ? { ...c, start: c.start + d, end: c.end + d, words: c.words.map((w) => [w[0], w[1] + d, w[2] + d] as Word) } : c;
}

export function resized(c: Caption, start: number, end: number): Caption {
  const k = (end - start) / Math.max(1, c.end - c.start);
  const at = (t: number) => Math.round(start + (t - c.start) * k);
  return { ...c, start: Math.round(start), end: Math.round(end), words: c.words.map((w) => [w[0], at(w[1]), at(w[2])] as Word) };
}

/** Two captions out of one, cut at `at`. Null when that would leave one of them without a word. */
export function split(c: Caption, at: number): [Caption, Caption] | null {
  const words = c.words.length ? c.words : spread(tokenize(c.text), c.start, c.end);
  if (words.length < 2) return null;
  let n = words.findIndex((w) => (w[1] + w[2]) / 2 >= at);
  if (n <= 0) n = at <= c.start + MIN_CAPTION_MS || n === 0 ? 1 : words.length - 1;
  const cut = Math.min(Math.max(at, c.start + MIN_CAPTION_MS), c.end - MIN_CAPTION_MS);
  const mid = at > c.start && at < c.end ? Math.round(cut) : words[n][1];
  const a = words.slice(0, n), b = words.slice(n);
  return [
    { ...c, end: mid, text: a.map((w) => w[0]).join(' '), words: a.map((w) => [w[0], Math.min(w[1], mid), Math.min(w[2], mid)] as Word) },
    { ...c, id: uid(), start: mid, text: b.map((w) => w[0]).join(' '), words: b.map((w) => [w[0], Math.max(w[1], mid), Math.max(w[2], mid)] as Word) },
  ];
}

export function merged(a: Caption, b: Caption): Caption {
  const wa = a.words.length ? a.words : spread(tokenize(a.text), a.start, a.end);
  const wb = b.words.length ? b.words : spread(tokenize(b.text), b.start, b.end);
  return { ...a, end: b.end, text: `${a.text.trim()} ${b.text.trim()}`.trim(), words: [...wa, ...wb] };
}

export const sorted = (list: Caption[]) => [...list].sort((a, b) => a.start - b.start);

// ---------- from the transcript ----------

/** A sentence as Prepisovňa returns it: words are [text, startMs, endMs, confidence] in episode time. */
export interface SrcSentence { idx: number; startMs: number; endMs: number; text: string; words: [string, number, number, number?][]; speaker: string | null }

const MAX_WORDS = 5;
const MAX_CHARS = 26;

/** Captions for the part [from, to) of an episode: short blocks (a few words each) that follow the spoken words. */
export function captionsFromSentences(sentences: SrcSentence[], from: number, to: number): Caption[] {
  const out: Caption[] = [];
  let cur: Word[] = [];
  let speaker: string | null = null;
  const flush = () => {
    if (!cur.length) return;
    out.push({ id: uid(), start: cur[0][1], end: Math.max(cur[cur.length - 1][2], cur[0][1] + MIN_CAPTION_MS), text: cur.map((w) => w[0]).join(' '), speaker, words: cur });
    cur = [];
  };
  for (const s of sentences) {
    if (s.endMs <= from || s.startMs >= to) continue;
    const src: Word[] = s.words.length ? s.words.map((w) => [String(w[0]).trim(), w[1], w[2]] as Word) : spread(tokenize(s.text), s.startMs, s.endMs);
    flush(); // a caption never runs over the end of a sentence or into another speaker
    speaker = s.speaker;
    for (const raw of src) {
      if (!raw[0] || raw[1] < from || raw[1] >= to) continue;
      const w: Word = [raw[0], raw[1] - from, Math.max(raw[1] + 60, Math.min(raw[2], to)) - from];
      const prev = cur[cur.length - 1];
      const chars = cur.reduce((n, x) => n + x[0].length + 1, 0);
      if (prev && (cur.length >= MAX_WORDS || chars + w[0].length > MAX_CHARS || w[1] - prev[2] > 600 || /[.?!…]$/.test(prev[0]))) flush();
      cur.push(w);
    }
  }
  flush();
  const list = sorted(out);
  // no overlaps; a short breath between two captions keeps the first one on screen (text that blinks is hard to read)
  for (let i = 0; i < list.length - 1; i++) {
    const c = list[i], next = list[i + 1];
    if (c.end > next.start || next.start - c.end <= 350) c.end = Math.max(c.start + 1, next.start);
  }
  return list;
}

// ---------- SRT ----------

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const stamp = (ms: number) => {
  const t = Math.max(0, Math.round(ms));
  return `${pad(Math.floor(t / 3_600_000))}:${pad(Math.floor(t / 60_000) % 60)}:${pad(Math.floor(t / 1000) % 60)},${pad(t % 1000, 3)}`;
};

export const toSrt = (captions: Caption[]) => sorted(captions).map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text.trim()}\n`).join('\n');

export interface Cue { start: number; end: number; text: string }
const TIME = /(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})/;

export function parseSrt(text: string): Cue[] {
  const out: Cue[] = [];
  for (const block of text.replace(/^﻿/, '').replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n').filter((l) => l.trim());
    const i = lines.findIndex((l) => TIME.test(l));
    if (i < 0) continue;
    const m = TIME.exec(lines[i])!;
    const ms = (o: number) => Number(m[o]) * 3_600_000 + Number(m[o + 1]) * 60_000 + Number(m[o + 2]) * 1000 + Number(m[o + 3].padEnd(3, '0'));
    const body = lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (body && ms(5) > ms(1)) out.push({ start: ms(1), end: ms(5), text: body });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Cues as captions of this clip. An SRT exported from Prepisovňa is in episode time: that is noticed and shifted.
 *  Cues outside the clip are left out; `inEpisodeTime` tells the caller which reading was used. */
export function captionsFromCues(cues: Cue[], doc: ClipDoc): { captions: Caption[]; inEpisodeTime: boolean } {
  const dur = durationMs(doc);
  const last = cues.reduce((n, c) => Math.max(n, c.end), 0);
  const inEpisodeTime = doc.source.from > 0 && last > dur + 1000;
  const off = inEpisodeTime ? doc.source.from : 0;
  const captions: Caption[] = [];
  for (const c of cues) {
    const start = Math.max(0, c.start - off), end = Math.min(dur, c.end - off);
    if (end - start < 50) continue;
    captions.push({ id: uid(), start, end, text: c.text, speaker: null, words: spread(tokenize(c.text), start, end) });
  }
  for (let i = 0; i < captions.length - 1; i++) if (captions[i].end > captions[i + 1].start) captions[i].end = captions[i + 1].start;
  return { captions, inEpisodeTime };
}

// ---------- speakers ----------

/** Speakers in the order they first appear in the captions (the colour of each follows this order). */
export function speakerOrder(d: ClipDoc): string[] {
  const out: string[] = [];
  for (const c of sorted(d.captions)) if (c.speaker && !out.includes(c.speaker)) out.push(c.speaker);
  for (const s of Object.keys(d.speakers)) if (!out.includes(s)) out.push(s);
  return out;
}

export const speakerName = (d: ClipDoc, s: string | null) => (s ? d.speakers[s]?.trim() || '' : '');

/** A small project that needs no server: what the template gallery and the Remotion bundle show by default. */
export function sampleDoc(template: TemplateId = 'eter'): ClipDoc {
  const lines: [string, string][] = [
    ['S1', 'Vitajte v éteri'], ['S1', 'študentského rádia TLIS'], ['S2', 'Dnes sa bavíme o tom'], ['S2', 'ako vzniká relácia'], ['S1', 'a prečo to celé robíme.'],
  ];
  const step = 1600;
  const captions: Caption[] = lines.map(([speaker, text], i) => ({ id: `s${i}`, start: i * step, end: (i + 1) * step, text, speaker, words: spread(tokenize(text), i * step + 80, (i + 1) * step - 150) }));
  return {
    v: 1, template, headline: '', description: '', episode: { id: 'sample', title: 'Ukážková epizóda', show: 'Ranná šou' },
    source: { from: 0, to: lines.length * step }, speakers: { S1: 'Kika', S2: 'Mišo' }, captions,
  };
}
