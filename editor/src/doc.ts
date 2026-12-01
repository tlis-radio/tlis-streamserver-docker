// The project document: everything a clip is. The editor changes it, the curator stores it (/api/clips), the
// renderer (src/remotion) draws it. Times are milliseconds from the start of the CLIP, not of the episode, except
// `source`, which says which part of the episode the clip is.
//
// A clip is a stack of LAYERS (background, visualizer, captions, free text, …), each with its own settings and its
// own stretch of time. A template is nothing more than a ready-made stack: applying one replaces the layers, and
// every layer can then be changed, removed or added to by hand. A blank project is a black background and captions.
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

export const LAYER_TYPES = ['background', 'visualizer', 'header', 'captions', 'text', 'progress'] as const;
export type LayerType = typeof LAYER_TYPES[number];
export type Props = Record<string, string | number | boolean>;
/** One layer. Later in `layers` = drawn on top. `p` = its settings (which ones depends on the type, see FIELDS in app/fields.ts). */
export interface Layer { id: string; type: LayerType; name: string; hidden?: boolean; start: number; end: number; p: Props }

export interface ClipDoc {
  v: 2;
  /** the template last applied (a label only: the layers are what is drawn) */
  template: string;
  /** the post's description: only shown in the Instagram preview, and there to be copied when posting */
  description: string;
  episode: { id: string; title: string; show: string | null };
  /** which part of the episode, in episode time */
  source: { from: number; to: number };
  /** S1 → "Kordo": the names the captions show above the text */
  speakers: Record<string, string>;
  captions: Caption[];
  layers: Layer[];
}

export const durationMs = (d: Pick<ClipDoc, 'source'>) => Math.max(1, d.source.to - d.source.from);
export const durationFrames = (d: Pick<ClipDoc, 'source'>) => Math.max(1, Math.round((durationMs(d) / 1000) * FPS));

let seq = 0;
export const uid = () => `c${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---------- layers and templates ----------

export const LAYER_LABEL: Record<LayerType, string> = { background: 'Pozadie', visualizer: 'Vizualizér', header: 'Hlavička', captions: 'Titulky', text: 'Text', progress: 'Priebeh' };

const DEFAULTS: Record<LayerType, Props> = {
  background: { style: 'solid', color: '#000000' },
  visualizer: { style: 'bars', y: 760, size: 1, color: '#E5261C', logo: true },
  header: { y: 302, color: '#FFFFFF', tile: 'red' },
  captions: { style: 'bold', y: 1215, size: 88, color: '#FFFFFF', names: true, upper: true },
  text: { text: 'Text', font: 'anton', x: 500, y: 480, size: 74, color: '#FFFFFF', upper: true },
  progress: { y: 1450, color: '#FFFFFF', ink: '#FFFFFF', title: true },
};

export function newLayer(type: LayerType, dur: number, p: Props = {}, name?: string): Layer {
  return { id: uid(), type, name: name ?? LAYER_LABEL[type], start: 0, end: dur, p: { ...DEFAULTS[type], ...p } };
}

export interface Preset { id: string; name: string; hint: string; layers: (dur: number) => Layer[] }
export const PRESETS: Preset[] = [
  {
    id: 'eter', name: 'Éter', hint: 'Červené svetlo, kruh zvuku okolo loga',
    layers: (d) => [
      newLayer('background', d, { style: 'eter' }),
      newLayer('visualizer', d, { style: 'ring', y: 770, color: '#FFFFFF' }),
      newLayer('header', d, { tile: 'dark' }),
      newLayer('captions', d),
      newLayer('progress', d),
    ],
  },
  {
    id: 'vlna', name: 'Vlna', hint: 'Čierna, stena červených pruhov',
    layers: (d) => [
      newLayer('background', d, { style: 'vlna' }),
      newLayer('visualizer', d, { style: 'bars', y: 760 }),
      newLayer('header', d),
      newLayer('captions', d, { style: 'reveal', size: 112 }),
      newLayer('progress', d, { color: '#E5261C' }),
    ],
  },
  {
    id: 'citat', name: 'Citát', hint: 'Papier, slovo zvýraznené fixkou',
    layers: (d) => [
      newLayer('background', d, { style: 'citat' }),
      newLayer('text', d, { text: '“', font: 'anton', x: 190, y: 640, size: 420, color: '#96120F', upper: false }, 'Úvodzovka'),
      newLayer('header', d, { color: '#171717' }),
      newLayer('captions', d, { style: 'marker', y: 1020, size: 82, color: '#171717', upper: false }),
      newLayer('visualizer', d, { style: 'line', y: 1348, color: '#96120F' }),
      newLayer('progress', d, { color: '#96120F', ink: '#171717' }),
    ],
  },
  {
    id: 'blank', name: 'Prázdny', hint: 'Čierne pozadie a titulky, zvyšok si poskladáš',
    layers: (d) => [newLayer('background', d), newLayer('captions', d)],
  },
];
export const presetOf = (id: string) => PRESETS.find((p) => p.id === id) ?? PRESETS[0];

/** The template's stack instead of the current one. Captions, speakers and the rest of the project stay. */
export const withPreset = (d: ClipDoc, id: string): ClipDoc => ({ ...d, template: id, layers: presetOf(id).layers(durationMs(d)) });

/** Projects saved by the first version had a template name and no layers. */
export function migrate(raw: unknown): ClipDoc {
  const d = raw as ClipDoc & { v: number; headline?: string };
  if (d.v === 2 && Array.isArray(d.layers)) return d;
  const dur = durationMs(d);
  const layers = presetOf(d.template).layers(dur);
  if (d.headline?.trim()) layers.push(newLayer('text', dur, { text: d.headline.trim() }, 'Nadpis'));
  const { headline: _h, ...rest } = d;
  return { ...rest, v: 2, description: d.description ?? '', layers };
}

// ---------- captions ----------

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

/** A caption at a new place and/or length; its words keep their share of it. */
export function resized(c: Caption, start: number, end: number): Caption {
  const k = (end - start) / Math.max(1, c.end - c.start);
  const at = (t: number) => Math.round(start + (t - c.start) * k);
  return { ...c, start: Math.round(start), end: Math.round(end), words: c.words.map((w) => [w[0], at(w[1]), at(w[2])] as Word) };
}
export const moved = (c: Caption, start: number) => resized(c, start, start + (c.end - c.start));

/** Two captions out of one, cut at `at`. Null when that would leave one of them without a word. */
export function split(c: Caption, at: number): [Caption, Caption] | null {
  const words = c.words.length ? c.words : spread(tokenize(c.text), c.start, c.end);
  if (words.length < 2) return null;
  let n = words.findIndex((w) => (w[1] + w[2]) / 2 >= at);
  if (n <= 0) n = n === 0 || at <= c.start ? 1 : words.length - 1;
  const mid = at > c.start + MIN_CAPTION_MS && at < c.end - MIN_CAPTION_MS ? Math.round(at) : words[n][1];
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
export function sampleDoc(template = 'eter'): ClipDoc {
  const lines: [string, string][] = [
    ['S1', 'Vitajte v éteri'], ['S1', 'študentského rádia TLIS'], ['S2', 'Dnes sa bavíme o tom'], ['S2', 'ako vzniká relácia'], ['S1', 'a prečo to celé robíme.'],
  ];
  const step = 1600;
  const captions: Caption[] = lines.map(([speaker, text], i) => ({ id: `s${i}`, start: i * step, end: (i + 1) * step, text, speaker, words: spread(tokenize(text), i * step + 80, (i + 1) * step - 150) }));
  const source = { from: 0, to: lines.length * step };
  return {
    v: 2, template, description: '', episode: { id: 'sample', title: 'Ukážková epizóda', show: 'Ranná šou' },
    source, speakers: { S1: 'Kika', S2: 'Mišo' }, captions, layers: presetOf(template).layers(durationMs({ source })),
  };
}
