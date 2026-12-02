// The project document: everything a clip is. The editor changes it, the curator stores it (/api/clips), the
// renderer (src/remotion) draws it. Times are milliseconds from the start of the CLIP, not of the episode, except
// `source`, which says which part of the episode the clip is.
//
// A clip is built like in any video editor: TRACKS stacked on top of each other (later in `tracks` = drawn on top),
// and on each track any number of ITEMS one after another: a background, a visualizer, a text, a picture, a video,
// a sound, … Every item has its own settings and its own stretch of time, can be cut in two, moved, stretched, and
// placed and sized right in the preview. One kind of track is special: the captions track, whose items are the
// captions themselves (`captions`), drawn in the track's style.
//
// A template is nothing more than ready-made tracks. A blank project is really blank: no episode, no audio, no
// tracks, no captions, just a length; an episode (its audio), captions and everything else are added on their own.
//
// Captions are a copy: made once from the transcript, then they belong to the project. Nothing done here is ever
// written back to the transcript.

export const FPS = 30;
export const WIDTH = 1080;
export const HEIGHT = 1920;
export const MAX_MS = 120_000;
export const MIN_MS = 200;
export const MIN_CAPTION_MS = MIN_MS;

/** What Instagram covers on a 1080×1920 reel: nothing that must be read goes outside this box. */
export const SAFE = { top: 250, bottom: 1500, left: 70, right: 930 };
export const SAFE_CX = (SAFE.left + SAFE.right) / 2;
export const SAFE_W = SAFE.right - SAFE.left;

/** [text, startMs, endMs] in clip time */
/** A sound item's asset that is a part of an episode, cut exactly on the server: ep:<episode id>:<fromMs>-<toMs>. */
export const EP_ASSET = /^ep:([A-Za-z0-9_-]{1,64}):(\d+)-(\d+)$/;

export type Word = [string, number, number];
export interface Caption { id: string; start: number; end: number; text: string; speaker: string | null; words: Word[] }

export const ITEM_TYPES = ['background', 'visualizer', 'header', 'text', 'progress', 'image', 'video', 'audio', 'shape', 'effect'] as const;
export type ItemType = typeof ITEM_TYPES[number];
export type Props = Record<string, string | number | boolean>;
/** A keyframe: [ms from the item's start, value, how it moves on to the next one]. */
export type Ease = 'linear' | 'smooth' | 'in' | 'out' | 'hold';
export type Key = [number, number, Ease?];
/** One thing on a track. `p` = its settings (which ones depends on the type, see app/fields.ts). `kf` = settings
 *  that change over time: for such a key the value comes from its keyframes, not from `p` (see propsAt). */
export interface Item { id: string; type: ItemType; start: number; end: number; p: Props; kf?: Record<string, Key[]>; fx?: Fx[] }

/** One thing in an item's STACK of motion and effects (see fx.ts for what each `t` does). An item can have any number
 *  of each kind, they all play together:
 *    in / out  a way on / off: `ms` long, starting `delay` ms after the item starts (in) or ending `delay` ms before
 *              it ends (out), moving by `ease`, `amount` times as strong
 *    loop      a motion for the whole time: `sp` times as fast, `amount` times as strong
 *    effect    one of the EFFECTS on this item alone (`amount` = how strong)
 *  The first in, out and loop that are on are also written into `p` (inT/inMs, outT/outMs, loopT/loopSp): that is
 *  what the timeline's fade corners, a transition over the previous item and a sound's volume read. Projects from
 *  before the stack have only those in `p`: fxOf reads them as a stack. */
export type FxKind = 'in' | 'out' | 'loop' | 'effect';
export interface Fx { id: string; kind: FxKind; t: string; ms?: number; delay?: number; ease?: string; amount?: number; sp?: number; off?: boolean }

/** The stack that the old settings in `p` stand for. */
export function legacyFx(p: Props): Fx[] {
  const out: Fx[] = [];
  const s = (k: string) => (typeof p[k] === 'string' ? (p[k] as string) : ''), n = (k: string, d: number) => (typeof p[k] === 'number' ? (p[k] as number) : d);
  if (s('inT') && n('inMs', 0) > 0) out.push({ id: 'p-in', kind: 'in', t: s('inT'), ms: n('inMs', 0) });
  if (s('outT') && n('outMs', 0) > 0) out.push({ id: 'p-out', kind: 'out', t: s('outT'), ms: n('outMs', 0) });
  if (s('loopT')) out.push({ id: 'p-loop', kind: 'loop', t: s('loopT'), sp: n('loopSp', 1) });
  return out;
}
export const fxOf = (i: Pick<Item, 'p' | 'fx'>): Fx[] => i.fx ?? legacyFx(i.p);

/** The item with this stack (and `p` kept in step with it, see Fx). */
export function withFx(i: Item, list: Fx[]): Item {
  const first = (kind: FxKind) => list.find((f) => f.kind === kind && !f.off && f.t && (kind === 'loop' || (f.ms ?? 0) > 0));
  const a = first('in'), b = first('out'), l = first('loop');
  return { ...i, fx: list, p: { ...i.p, inT: a?.t ?? '', inMs: a?.ms ?? 0, outT: b?.t ?? '', outMs: b?.ms ?? 0, loopT: l?.t ?? '', loopSp: l?.sp ?? 1 } };
}

/** One more thing on the item's stack, with the usual settings for its kind. */
export function addFx(i: Item, kind: FxKind, t: string): Item {
  const len = i.end - i.start;
  const fx: Fx = kind === 'loop' ? { id: uid(), kind, t, sp: 1, amount: 1 } : kind === 'effect' ? { id: uid(), kind, t, amount: 0.6 } : { id: uid(), kind, t, ms: Math.round(Math.min(500, Math.max(100, len / 2))), delay: 0, ease: 'out', amount: 1 };
  return withFx(i, [...fxOf(i), fx]);
}

/** The length of the item's first way in / out (dragging the corner of its block): a fade when it had none. */
export function withEdge(i: Item, side: 'in' | 'out', ms: number): Item {
  const list = fxOf(i);
  const cur = list.find((f) => f.kind === side && !f.off);
  if (cur) return withFx(i, list.map((f) => (f === cur ? { ...f, ms } : f)));
  return ms > 0 ? withFx(i, [...list, { id: uid(), kind: side, t: 'fade', ms, delay: 0, ease: 'out', amount: 1 }]) : i;
}
/** kind 'captions': the items are the project's captions and `p` is how they look. */
export interface Track { id: string; name: string; kind: 'items' | 'captions'; hidden?: boolean; p: Props; items: Item[] }

export interface Episode { id: string; title: string; show: string | null }

/** The episode's audio: how loud, fading in and out (ms), and noise taken out on the server. */
export interface EpisodeAudio { volume: number; in: number; out: number; denoise: boolean }
export const AUDIO0: EpisodeAudio = { volume: 1, in: 0, out: 0, denoise: false };
/** A marker on the ruler (key M), in clip time. */
export interface Marker { id: string; ms: number }

export interface ClipDoc {
  v: 3;
  /** the template last applied (a label only: the tracks are what is drawn) */
  template: string;
  /** the post's description: only shown in the Instagram preview, and there to be copied when posting */
  description: string;
  /** the episode the audio comes from; null = no episode audio (a blank project before one is chosen) */
  episode: Episode | null;
  /** which part of the episode, in episode time. Without an episode only its length counts (from is 0). */
  source: { from: number; to: number };
  /** S1 → "Kordo": the names the captions show above the text */
  speakers: Record<string, string>;
  captions: Caption[];
  tracks: Track[];
  /** missing in projects saved before it existed: AUDIO0 */
  audio?: EpisodeAudio;
  markers?: Marker[];
}

export const durationMs = (d: Pick<ClipDoc, 'source'>) => Math.max(1, d.source.to - d.source.from);
export const durationFrames = (d: Pick<ClipDoc, 'source'>, fps = FPS) => Math.max(1, Math.round((durationMs(d) / 1000) * fps));

let seq = 0;
export const uid = () => `c${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---------- items, tracks, templates ----------

export const ITEM_LABEL: Record<ItemType, string> = { background: 'Pozadie', visualizer: 'Vizualizér', header: 'Hlavička', text: 'Text', progress: 'Priebeh', image: 'Obrázok', video: 'Video', audio: 'Zvuk', shape: 'Tvar', effect: 'Efekt' };

const DEFAULTS: Record<ItemType, Props> = {
  background: { style: 'solid', color: '#000000' },
  visualizer: { style: 'bars', x: SAFE_CX, y: 760, size: 1, color: '#E5261C', logo: true },
  header: { x: SAFE_CX, y: 302, scale: 1, color: '#FFFFFF', tile: 'red' },
  text: { text: 'Text', font: 'anton', x: SAFE_CX, y: 480, size: 74, color: '#FFFFFF', upper: true },
  progress: { x: SAFE_CX, y: 1450, scale: 1, color: '#FFFFFF', ink: '#FFFFFF', title: true },
  image: { asset: '', fit: 'contain', x: WIDTH / 2, y: HEIGHT / 2, w: 720, h: 720 },
  video: { asset: '', fit: 'cover', x: WIDTH / 2, y: HEIGHT / 2, w: WIDTH, h: HEIGHT, from: 0, volume: 1 },
  audio: { asset: '', from: 0, volume: 1 },
  shape: { shape: 'rect', fill: '#E5261C', stroke: '#FFFFFF', strokeW: 0, radius: 0, x: WIDTH / 2, y: HEIGHT / 2, w: 400, h: 400 },
  effect: { style: 'vignette', amount: 0.6 },
};
export const CAPTION_STYLE: Props = { style: 'tlis', x: SAFE_CX, y: 1480, scale: 1, size: 92, color: '#FFFFFF', names: false, upper: true };

export const newItem = (type: ItemType, start: number, end: number, p: Props = {}): Item => ({ id: uid(), type, start: Math.round(start), end: Math.round(end), p: { ...DEFAULTS[type], ...p } });
export const newTrack = (name: string, items: Item[] = []): Track => ({ id: uid(), name, kind: 'items', p: {}, items });
export const captionsTrack = (p: Props = {}): Track => ({ id: uid(), name: 'Titulky', kind: 'captions', p: { ...CAPTION_STYLE, ...p }, items: [] });
/** A track holding one item of that type for the whole clip. */
const one = (type: ItemType, dur: number, p: Props = {}, name?: string) => newTrack(name ?? ITEM_LABEL[type], [newItem(type, 0, dur, p)]);

/** The TLIS watermark over everything, the whole clip long (the pictures come with the editor, see remotion/brand.ts). */
export const watermarkTrack = (dur: number, dark = false) =>
  one('image', dur, { asset: dark ? 'tlis:watermark-dark' : 'tlis:watermark', name: 'TLIS watermark', fit: 'cover', x: WIDTH / 2, y: HEIGHT / 2, w: WIDTH, h: HEIGHT }, 'Watermark');

/** The TLIS logo animation over the last half second of every reel. */
export const OUTRO_MS = 480;
export const outroTrack = (dur: number) =>
  newTrack('Outro', [newItem('video', Math.max(0, dur - OUTRO_MS), dur, { asset: 'tlis:outro', name: 'TLIS outro', fit: 'cover', x: WIDTH / 2, y: HEIGHT / 2, w: WIDTH, h: HEIGHT, from: 0, volume: 1 })]);

export interface Preset { id: string; name: string; hint: string; tracks: (dur: number) => Track[] }
export const PRESETS: Preset[] = [
  {
    id: 'eter', name: 'Éter', hint: 'Červené svetlo, kruh zvuku okolo loga',
    tracks: (d) => [one('background', d, { style: 'eter' }), one('visualizer', d, { style: 'ring', y: 770, color: '#FFFFFF' }), one('header', d, { tile: 'dark' }), captionsTrack(), one('progress', d), watermarkTrack(d), outroTrack(d)],
  },
  {
    id: 'vlna', name: 'Vlna', hint: 'Čierna, stena červených pruhov',
    tracks: (d) => [one('background', d, { style: 'vlna' }), one('visualizer', d, { style: 'bars', y: 760 }), one('header', d), captionsTrack(), one('progress', d, { color: '#E5261C' }), watermarkTrack(d), outroTrack(d)],
  },
  {
    id: 'citat', name: 'Citát', hint: 'Papier, slovo zvýraznené fixkou',
    tracks: (d) => [
      one('background', d, { style: 'citat' }),
      one('text', d, { text: '“', x: 190, y: 640, size: 420, color: '#96120F', upper: false }, 'Úvodzovka'),
      one('header', d, { color: '#171717' }),
      captionsTrack({ style: 'marker', y: 1020, size: 82, color: '#171717', upper: false }),
      one('visualizer', d, { style: 'line', y: 1348, color: '#96120F' }),
      one('progress', d, { color: '#96120F', ink: '#171717' }),
      watermarkTrack(d, true),
      outroTrack(d),
    ],
  },
];
/** Not a template: nothing at all. */
export const BLANK = 'blank';
export const BLANK_MS = 30_000;
export const presetOf = (id: string) => PRESETS.find((p) => p.id === id) ?? PRESETS[0];
export const presetTracks = (id: string, dur: number) => (id === BLANK ? [] : presetOf(id).tracks(dur));
export const presetName = (id: string) => (id === BLANK ? 'Prázdny' : presetOf(id).name);

/** The template's tracks instead of the current ones. Captions, speakers and the rest of the project stay. */
export const withPreset = (d: ClipDoc, id: string): ClipDoc => ({ ...d, template: id, tracks: presetTracks(id, durationMs(d)) });

/** A project with nothing in it. */
export const blankDoc = (): ClipDoc => ({ v: 3, template: BLANK, description: '', episode: null, source: { from: 0, to: BLANK_MS }, speakers: {}, captions: [], tracks: [] });

/** Another episode, another part of it, or just another length. Items that ran to the end still do; what lies past
 *  the new end is cut. Captions made for other audio would be out of step, so they stay only when the audio is the
 *  same stretch from the same start. */
export function withSource(d: ClipDoc, episode: Episode | null, source: { from: number; to: number }): ClipDoc {
  const old = durationMs(d), dur = Math.max(1, source.to - source.from);
  const same = (d.episode?.id ?? null) === (episode?.id ?? null) && d.source.from === source.from;
  const tracks = d.tracks.map((t) => ({ ...t, items: t.items.filter((i) => i.start < dur - 50).map((i) => ({ ...i, end: i.end >= old ? dur : Math.min(i.end, dur) })) }));
  const captions = same ? d.captions.filter((c) => c.start < dur - 50).map((c) => (c.end > dur ? resized(c, c.start, dur) : c)) : [];
  return { ...d, episode, source, tracks, captions };
}

/** Projects saved by earlier versions: v1 had a template name only, v2 one "layer" per row. */
export function migrate(raw: unknown): ClipDoc {
  const d = raw as Omit<ClipDoc, 'v'> & { v: number; headline?: string; layers?: { id: string; type: string; name: string; hidden?: boolean; start: number; end: number; p: Props }[] };
  if (d.v === 3 && Array.isArray(d.tracks)) return d as ClipDoc;
  const dur = durationMs(d);
  let tracks: Track[];
  if (Array.isArray(d.layers)) {
    tracks = d.layers.map((l) => (l.type === 'captions'
      ? { ...captionsTrack(l.p), name: l.name, hidden: l.hidden }
      : { ...newTrack(l.name, [newItem(l.type as ItemType, l.start, Math.min(l.end, dur), l.p)]), hidden: l.hidden }));
  } else {
    tracks = presetTracks(d.template, dur);
    if (d.headline?.trim()) tracks.push(one('text', dur, { text: d.headline.trim() }, 'Nadpis'));
  }
  const { headline: _h, layers: _l, ...rest } = d;
  return { ...rest, v: 3, description: d.description ?? '', episode: d.episode ?? null, tracks };
}

export const findItem = (d: ClipDoc, id: string) => { for (const t of d.tracks) { const i = t.items.find((x) => x.id === id); if (i) return { track: t, item: i }; } return null; };
export const mapItem = (d: ClipDoc, id: string, fn: (i: Item) => Item): ClipDoc => ({ ...d, tracks: d.tracks.map((t) => (t.items.some((i) => i.id === id) ? { ...t, items: t.items.map((i) => (i.id === id ? fn(i) : i)) } : t)) });
export const mapTrack = (d: ClipDoc, id: string, fn: (t: Track) => Track): ClipDoc => ({ ...d, tracks: d.tracks.map((t) => (t.id === id ? fn(t) : t)) });

/** Two items out of one, cut at `at`. A video or a sound goes on in the second part where the first one stopped. */
export function splitItem(i: Item, at: number): [Item, Item] | null {
  const cut = Math.round(at);
  if (cut < i.start + MIN_MS || cut > i.end - MIN_MS) return null;
  const from = typeof i.p.from === 'number' ? i.p.from : 0;
  const speed = typeof i.p.speed === 'number' && i.p.speed > 0 ? i.p.speed : 1;
  const media = i.type === 'video' || i.type === 'audio';
  const rel = cut - i.start;
  // keyframes go with the part they are in; both parts keep the value there was at the cut
  let kfA: Record<string, Key[]> | undefined, kfB: Record<string, Key[]> | undefined;
  if (i.kf) {
    kfA = {}; kfB = {};
    for (const [k, keys] of Object.entries(i.kf)) {
      if (!keys.length) continue;
      const v = keyValue(keys, rel);
      kfA[k] = [...keys.filter((x) => x[0] < rel), [rel, v]];
      kfB[k] = [[0, v], ...keys.filter((x) => x[0] > rel).map((x) => [x[0] - rel, x[1], x[2]] as Key)];
    }
  }
  // the first part keeps the way in, the second the way out: a cut has neither
  const stack = fxOf(i);
  const a: Item = { ...withFx(i, stack.filter((f) => f.kind !== 'out')), end: cut, kf: kfA };
  const b: Item = { ...withFx(i, stack.filter((f) => f.kind !== 'in').map((f) => ({ ...f, id: uid() }))), id: uid(), start: cut, kf: kfB };
  if (media) {
    // a curve or a reversed video maps the whole item onto its source: each part keeps its share of it
    const len = i.end - i.start;
    if (i.p.curve || i.p.reverse) {
      const s0 = typeof i.p.seg0 === 'number' ? i.p.seg0 : 0, s1 = typeof i.p.seg1 === 'number' ? i.p.seg1 : 1;
      const mid = s0 + (s1 - s0) * (rel / len);
      a.p = { ...a.p, seg0: s0, seg1: mid, segLen: typeof i.p.segLen === 'number' ? i.p.segLen : len };
      b.p = { ...b.p, seg0: mid, seg1: s1, segLen: typeof i.p.segLen === 'number' ? i.p.segLen : len };
    } else b.p = { ...b.p, from: from + (rel / 1000) * speed };
  }
  return [a, b];
}

/** The value keyframes give at `t` (ms from the item's start). */
export function keyValue(keys: Key[], t: number): number {
  if (!keys.length) return 0;
  if (t <= keys[0][0]) return keys[0][1];
  for (let n = 0; n < keys.length - 1; n++) {
    const [t0, v0, e] = keys[n], [t1, v1] = keys[n + 1];
    if (t < t1) {
      const x = (t - t0) / Math.max(1, t1 - t0);
      const k = e === 'hold' ? 0 : e === 'smooth' ? (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2) : e === 'in' ? x * x * x : e === 'out' ? 1 - Math.pow(1 - x, 3) : x;
      return v0 + (v1 - v0) * k;
    }
  }
  return keys[keys.length - 1][1];
}

/** The settings at `t` ms from the item's start: the keyframed ones from their keyframes. */
export function propsAt(i: Pick<Item, 'p' | 'kf'>, t: number): Props {
  if (!i.kf) return i.p;
  const out: Props = { ...i.p };
  for (const [k, keys] of Object.entries(i.kf)) if (keys.length) out[k] = Math.round(keyValue(keys, t) * 1000) / 1000;
  return out;
}

/** Is [start, end) free on this track (optionally ignoring one item)? */
export const isFree = (t: Track, start: number, end: number, except?: string) => t.items.every((i) => i.id === except || i.end <= start || i.start >= end);

// ---------- where an item is in the picture ----------

export interface Box { x: number; y: number; w: number; h: number }
const num = (p: Props, k: string, d: number) => (typeof p[k] === 'number' ? (p[k] as number) : d);

/** The frame drawn around an item in the preview: centre and size in video pixels. Null = it has no place of its own
 *  (a background fills the picture, a sound is not seen). For text and the ready-made pieces this is a close guess. */
export function boxOf(type: ItemType | 'captions', p: Props): Box | null {
  const x = num(p, 'x', SAFE_CX), y = num(p, 'y', HEIGHT / 2), k = num(p, 'scale', 1);
  switch (type) {
    case 'background': case 'audio': case 'effect': return null;
    case 'image': case 'video': case 'shape': return { x, y, w: num(p, 'w', WIDTH), h: num(p, 'h', HEIGHT) };
    case 'visualizer': {
      const s = num(p, 'size', 1);
      return p.style === 'ring' ? { x, y, w: 700 * s, h: 700 * s } : p.style === 'line' ? { x, y, w: SAFE_W - 80, h: 110 * s } : { x, y, w: SAFE_W - 60, h: 500 * s };
    }
    case 'header': return { x, y, w: 780 * k, h: 104 * k };
    case 'progress': return { x, y, w: (SAFE_W - 80) * k, h: 90 * k };
    case 'captions': return { x, y, w: SAFE_W * k, h: 400 * k };
    case 'text': {
      const size = num(p, 'size', 74);
      const text = String(p.text ?? '');
      const lines = text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil((l.length * size * 0.5) / SAFE_W)), 0);
      const widest = Math.min(SAFE_W, Math.max(size, ...text.split('\n').map((l) => l.length * size * 0.52)));
      return { x, y, w: widest + size * 0.4, h: lines * size * 1.1 + size * 0.2 };
    }
  }
}

/** The settings after the item was made `f` times bigger (dragging a corner of its frame). */
export function scaled(type: ItemType | 'captions', p: Props, f: number): Props {
  const mul = (k: string, d: number, lo: number, hi: number) => ({ [k]: Math.round(Math.min(hi, Math.max(lo, num(p, k, d) * f)) * 100) / 100 });
  if (type === 'image' || type === 'video' || type === 'shape') return { ...p, ...mul('w', WIDTH, 20, 6000), ...mul('h', HEIGHT, 20, 6000) };
  if (type === 'visualizer') return { ...p, ...mul('size', 1, 0.1, 5) };
  if (type === 'text') return { ...p, ...mul('size', 74, 10, 900) };
  return { ...p, ...mul('scale', 1, 0.1, 5) };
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
  const mid = at > c.start + MIN_MS && at < c.end - MIN_MS ? Math.round(at) : words[n][1];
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

export const sorted = <T extends { start: number }>(list: T[]) => [...list].sort((a, b) => a.start - b.start);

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
    out.push({ id: uid(), start: cur[0][1], end: Math.max(cur[cur.length - 1][2], cur[0][1] + MIN_MS), text: cur.map((w) => w[0]).join(' '), speaker, words: cur });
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
    v: 3, template, description: '', episode: { id: 'sample', title: 'Ukážková epizóda', show: 'Ranná šou' },
    source, speakers: { S1: 'Kika', S2: 'Mišo' }, captions, tracks: presetTracks(template, durationMs({ source })),
  };
}
