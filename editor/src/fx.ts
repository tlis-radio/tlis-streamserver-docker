// What moves and colours an item, shared by the renderer (src/remotion) and the editor (its menus and the timeline):
//   in / out   how an item comes on and goes off: `inT`/`inMs`, `outT`/`outMs` in its settings. A fade is the plain
//              one, set by dragging the corner handles of a block on the timeline. When an item with a way in
//              starts right where the previous item on its layer ends, it plays OVER that one (the previous keeps
//              going under it for that long): that is a transition between two clips.
//   loop       a motion that runs the whole time the item is on (`loopT`, `loopSp`)
//   speed      video and sound: `speed` (×), `curve` (a speed ramp) and `reverse` (video)
//   colour     a filter (`filter`, `fAmount`) and adjustments (`bright`, `contrast`, `sat`, `temp`, `hue`, `fade`, `blurA`)
//   mask       pictures and videos: `mask`, `maskSize`, `feather`, `maskRot`, `maskInv`
//   key        pictures and videos: a colour taken out (green screen): `key`, `keyColor`, `keySim`, `keySoft`
//   effects    an 'effect' item: it changes everything on the layers under it while it is on
// An item has a STACK of these (Fx in doc.ts): any number of ways in, ways out, loops and effects of its own, all
// playing together, each with its own length, delay, curve and strength.
import { legacyFx, type Fx, type Props } from './doc';

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const num = (p: Props, k: string, d: number) => (typeof p[k] === 'number' ? (p[k] as number) : d);
const str = (p: Props, k: string, d = '') => (typeof p[k] === 'string' ? (p[k] as string) : d);

export const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);
export const easeIn = (x: number) => x * x * x;
const backOut = (x: number) => { const c = 1.9; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
const smooth = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
/** how a way in / out moves over its length */
export const EASES = [{ id: 'out', label: 'Spomalenie' }, { id: 'linear', label: 'Rovnomerne' }, { id: 'smooth', label: 'Plynulo' }, { id: 'in', label: 'Zrýchlenie' }, { id: 'back', label: 'Odraz' }];
const EASE: Record<string, (x: number) => number> = { out: easeOut, linear: (x) => x, smooth, in: easeIn, back: backOut };

// ---------- in and out ----------

export interface Anim { id: string; label: string; outLabel?: string; textOnly?: boolean }
export const ANIMS: Anim[] = [
  { id: 'fade', label: 'Prelínanie' },
  { id: 'slide-l', label: 'Zľava', outLabel: 'Doľava' },
  { id: 'slide-r', label: 'Sprava', outLabel: 'Doprava' },
  { id: 'slide-u', label: 'Zhora', outLabel: 'Hore' },
  { id: 'slide-d', label: 'Zdola', outLabel: 'Dole' },
  { id: 'zoom-in', label: 'Priblíženie' },
  { id: 'zoom-out', label: 'Oddialenie' },
  { id: 'pop', label: 'Vyskočenie' },
  { id: 'blur', label: 'Rozmazanie' },
  { id: 'spin', label: 'Otočenie' },
  { id: 'wipe-r', label: 'Stieranie →' },
  { id: 'wipe-l', label: 'Stieranie ←' },
  { id: 'wipe-d', label: 'Stieranie ↓' },
  { id: 'wipe-u', label: 'Stieranie ↑' },
  { id: 'iris', label: 'Kruh' },
  { id: 'flash-b', label: 'Cez čiernu' },
  { id: 'flash-w', label: 'Cez bielu' },
  { id: 'glitch', label: 'Glitch' },
  { id: 'type', label: 'Písací stroj', textOnly: true },
  { id: 'words', label: 'Po slovách', textOnly: true },
];
export const animLabel = (id: string, side: 'in' | 'out') => { const a = ANIMS.find((x) => x.id === id); return a ? (side === 'out' && a.outLabel) || a.label : 'Žiadny'; };

export const LOOPS = [
  { id: 'pulse', label: 'Pulz' }, { id: 'beat', label: 'Do rytmu' }, { id: 'float', label: 'Vznášanie' }, { id: 'swing', label: 'Hojdanie' },
  { id: 'shake', label: 'Chvenie' }, { id: 'spin', label: 'Točenie' }, { id: 'blink', label: 'Blikanie' }, { id: 'kenburns', label: 'Pomalý nájazd' },
];

/** How an item looks on top of its own settings at one moment. */
export interface Look {
  tx: number; ty: number; scale: number; rot: number; opacity: number; blur: number;
  /** clip-path in video pixels (wipes), or null */
  clip: string | null;
  /** a colour over everything below (through black / white) */
  flash: { color: string; a: number } | null;
  /** extra hue and sideways split for a glitch */
  glitch: number;
  /** 0..1 of a text shown (typewriter, word by word) */
  reveal: number; revealBy: 'char' | 'word' | null;
  /** 0..1: sound */
  volume: number;
  /** the item's own effects: grey, colours split sideways, slant, and the ones drawn over it */
  gray: number; rgb: number; skew: number; over: { t: string; k: number }[];
}

const hash = (n: number) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };

/** `box` = where the item is (for wipes), `local` = ms since it started, `len` = how long it is, `tail` = ms it goes
 *  on under the next item that comes on over it, `bass` = 0..1, `W`/`H` = the picture. */
export function lookAt(p: Props, local: number, len: number, tail: number, bass: number, box: { x: number; y: number; w: number; h: number } | null, W: number, H: number, fx?: Fx[]): Look {
  const L: Look = { tx: 0, ty: 0, scale: 1, rot: 0, opacity: 1, blur: 0, clip: null, flash: null, glitch: 0, reveal: 1, revealBy: null, volume: 1, gray: 0, rgb: 0, skew: 0, over: [] };
  const b = box ?? { x: W / 2, y: H / 2, w: W, h: H };
  const apply = (id: string, a: number, side: 'in' | 'out', x: number, k: number) => {
    if (a === 0) return;
    L.volume *= clamp01(1 - a);
    switch (id) {
      case 'fade': L.opacity *= 1 - a; break;
      case 'slide-l': L.tx -= W * a * k; break;
      case 'slide-r': L.tx += W * a * k; break;
      case 'slide-u': L.ty -= H * 0.7 * a * k; break;
      case 'slide-d': L.ty += H * 0.7 * a * k; break;
      case 'zoom-in': L.scale *= side === 'in' ? 1 - 0.6 * a * k : 1 + 0.6 * a * k; L.opacity *= 1 - a; break;
      case 'zoom-out': L.scale *= side === 'in' ? 1 + 0.6 * a * k : 1 - 0.6 * a * k; L.opacity *= 1 - a; break;
      case 'pop': L.scale *= Math.max(0, backOut(x)); L.opacity *= clamp01(x * 3); break;
      case 'blur': L.blur += 40 * a * k; L.opacity *= 1 - a * a; break;
      case 'spin': L.rot += (side === 'in' ? -1 : 1) * 300 * a * k; L.scale *= 1 - 0.9 * a; L.opacity *= 1 - a * 0.5; break;
      case 'iris': { const r = Math.hypot(b.w, b.h) / 2 * (1 - a); L.clip = `circle(${r}px at ${b.x}px ${b.y}px)`; break; }
      case 'wipe-r': case 'wipe-l': case 'wipe-d': case 'wipe-u': {
        // the hidden part, measured on the item's own frame
        const l = b.x - b.w / 2, t = b.y - b.h / 2, r = W - (b.x + b.w / 2), bt = H - (b.y + b.h / 2);
        const fw = b.w * a, fh = b.h * a;
        const hideRight = (id === 'wipe-r') === (side === 'in');
        const hideBottom = (id === 'wipe-d') === (side === 'in');
        L.clip = id === 'wipe-r' || id === 'wipe-l'
          ? `inset(${t - 2000}px ${hideRight ? r + fw : r - 2000}px ${bt - 2000}px ${hideRight ? l - 2000 : l + fw}px)`
          : `inset(${hideBottom ? t - 2000 : t + fh}px ${r - 2000}px ${hideBottom ? bt + fh : bt - 2000}px ${l - 2000}px)`;
        break;
      }
      case 'flash-b': case 'flash-w': L.flash = { color: id === 'flash-b' ? '#000' : '#fff', a: clamp01(a * 1.15) }; break;
      case 'glitch': {
        const f = Math.floor(local / 50);
        L.glitch = a; L.tx += (hash(f) - 0.5) * 120 * a * k; L.opacity *= hash(f + 9) < a * 0.5 ? 0 : 1;
        break;
      }
      case 'type': case 'words': L.reveal = Math.min(L.reveal, 1 - a); L.revealBy = id === 'type' ? 'char' : 'word'; break;
    }
  };
  for (const f of fx ?? legacyFx(p)) {
    if (f.off || !f.t) continue;
    if (f.kind === 'in' || f.kind === 'out') {
      const ms = f.ms ?? 0, delay = f.delay ?? 0;
      // an item going on under the next one does not go out on its own: the next comes over it
      if (ms <= 0 || (f.kind === 'out' && tail)) continue;
      const t = f.kind === 'in' ? local - delay : len - delay - local;
      if (t >= ms) continue;
      const x = clamp01(t / ms);
      apply(f.t, 1 - (EASE[f.ease ?? 'out'] ?? easeOut)(x), f.kind, x, f.amount ?? 1);
    } else if (f.kind === 'loop') {
      const k = f.amount ?? 1, sec = (local / 1000) * (f.sp ?? 1);
      switch (f.t) {
        case 'pulse': L.scale *= 1 + 0.06 * k * Math.sin(sec * Math.PI * 2.2); break;
        case 'beat': L.scale *= 1 + 0.14 * k * bass; break;
        case 'float': L.ty += 22 * k * Math.sin(sec * Math.PI); break;
        case 'swing': L.rot += 7 * k * Math.sin(sec * Math.PI * 1.3); break;
        case 'shake': { const n = Math.floor(sec * 24); L.tx += (hash(n) - 0.5) * 16 * k; L.ty += (hash(n + 3) - 0.5) * 16 * k; break; }
        case 'spin': L.rot += sec * 90; break;
        case 'blink': L.opacity *= 1 - 0.65 * clamp01(k) * (0.5 - 0.5 * Math.cos(sec * Math.PI * 2)); break;
        case 'kenburns': L.scale *= 1 + 0.18 * k * clamp01(local / Math.max(1, len)); break;
      }
    } else {
      const k = f.amount ?? 0.6, n = Math.floor(local / 33);
      switch (f.t) {
        case 'shake': L.tx += (hash(n) - 0.5) * 70 * k; L.ty += (hash(n + 7) - 0.5) * 70 * k; L.rot += (hash(n + 3) - 0.5) * 3 * k; break;
        case 'beatzoom': L.scale *= 1 + 0.16 * bass * k; break;
        case 'push': L.scale *= 1 + 0.25 * k * clamp01(local / Math.max(1, len)); break;
        case 'rgb': L.rgb += k; break;
        case 'glitch': if (hash(Math.floor(local / 180)) < 0.35 * k + 0.1) { L.tx += (hash(n) - 0.5) * 140 * k; L.skew += (hash(n + 5) - 0.5) * 12 * k; L.glitch = Math.max(L.glitch, hash(n + 2) * k); } break;
        case 'blur': L.blur += 24 * k; break;
        case 'bw': L.gray += k; break;
        default: L.over.push({ t: f.t, k });
      }
    }
  }
  if (tail && local > len) L.volume *= clamp01(1 - (local - len) / tail);
  L.opacity = clamp01(L.opacity);
  return L;
}

// ---------- speed ----------

export const CURVES = [
  { id: 'montaz', label: 'Montáž', pts: [1.8, 1.8, 0.45, 0.45, 1.8, 1.8] },
  { id: 'hrdina', label: 'Hrdina', pts: [1.2, 1.2, 0.25, 0.25, 1.2, 1.2] },
  { id: 'skok', label: 'Skok', pts: [0.5, 0.5, 2.6, 2.6, 0.5, 0.5] },
  { id: 'zrychlenie', label: 'Zrýchlenie', pts: [0.3, 0.6, 1.2, 1.8, 2.2] },
  { id: 'spomalenie', label: 'Spomalenie', pts: [2.2, 1.8, 1.2, 0.6, 0.3] },
  { id: 'vlna', label: 'Vlna', pts: [0.5, 1.8, 0.5, 1.8, 0.5] },
];

const cumCache = new Map<string, number[]>();
/** 0..1 of the item → 0..1 of its source, for a speed curve (how far the source has played). */
export function curvePos(id: string, u: number): number {
  const c = CURVES.find((x) => x.id === id);
  if (!c) return u;
  let cum = cumCache.get(id);
  if (!cum) {
    const N = 200, sp = (x: number) => { const f = x * (c.pts.length - 1), i = Math.min(c.pts.length - 2, Math.floor(f)); return c.pts[i] + (c.pts[i + 1] - c.pts[i]) * (f - i); };
    cum = [0];
    for (let i = 1; i <= N; i++) cum.push(cum[i - 1] + sp((i - 0.5) / N));
    const total = cum[N];
    cum = cum.map((v) => v / total);
    cumCache.set(id, cum);
  }
  const f = clamp01(u) * (cum.length - 1), i = Math.min(cum.length - 2, Math.floor(f));
  return cum[i] + (cum[i + 1] - cum[i]) * (f - i);
}

/** Where in the source (seconds) a video with a curve or played backwards is at `local` ms of the item. */
export function sourceSec(p: Props, local: number, len: number): number {
  const from = num(p, 'from', 0), speed = num(p, 'speed', 1);
  const segLen = num(p, 'segLen', len), s0 = num(p, 'seg0', 0), s1 = num(p, 'seg1', 1);
  const u = s0 + (s1 - s0) * clamp01(local / Math.max(1, len));
  let f = str(p, 'curve') ? curvePos(str(p, 'curve'), u) : u;
  if (p.reverse === true) f = 1 - f;
  return from + (speed * segLen / 1000) * f;
}

// ---------- colour ----------

export interface Grade { bright: number; contrast: number; sat: number; temp: number; hue: number; fade: number; gray: number; sepia: number; blurA: number }
const G0: Grade = { bright: 0, contrast: 0, sat: 0, temp: 0, hue: 0, fade: 0, gray: 0, sepia: 0, blurA: 0 };
export const FILTERS: { id: string; label: string; g: Partial<Grade> }[] = [
  { id: 'bw', label: 'Čiernobiely', g: { gray: 1, contrast: 0.15 } },
  { id: 'noir', label: 'Noir', g: { gray: 1, contrast: 0.5, bright: -0.08 } },
  { id: 'warm', label: 'Teplý', g: { temp: 0.55, sat: 0.1 } },
  { id: 'cold', label: 'Studený', g: { temp: -0.55, contrast: 0.05 } },
  { id: 'vintage', label: 'Vintage', g: { sepia: 0.35, contrast: -0.1, sat: -0.2, fade: 0.15 } },
  { id: 'cinema', label: 'Kino', g: { contrast: 0.22, sat: -0.12, temp: 0.18, fade: 0.05 } },
  { id: 'vivid', label: 'Výrazný', g: { sat: 0.5, contrast: 0.2 } },
  { id: 'faded', label: 'Vybledlý', g: { fade: 0.3, sat: -0.3, contrast: -0.1 } },
  { id: 'dream', label: 'Sen', g: { bright: 0.1, sat: 0.2, fade: 0.12, blurA: 0.6 } },
  { id: 'tlis', label: 'TLIS červená', g: { temp: 0.35, sat: 0.25, contrast: 0.15, hue: -6 } },
];
export const ADJUST: { key: keyof Grade; label: string; min: number; max: number; step: number }[] = [
  { key: 'bright', label: 'Jas', min: -1, max: 1, step: 0.05 },
  { key: 'contrast', label: 'Kontrast', min: -1, max: 1, step: 0.05 },
  { key: 'sat', label: 'Sýtosť', min: -1, max: 1, step: 0.05 },
  { key: 'temp', label: 'Teplota', min: -1, max: 1, step: 0.05 },
  { key: 'hue', label: 'Odtieň', min: -180, max: 180, step: 1 },
  { key: 'fade', label: 'Vyblednutie', min: 0, max: 1, step: 0.05 },
  { key: 'blurA', label: 'Rozmazanie', min: 0, max: 40, step: 0.5 },
];

/** The filter preset (at its strength) plus the adjustments. */
export function gradeOf(p: Props): Grade {
  const g = { ...G0 };
  const f = FILTERS.find((x) => x.id === p.filter);
  if (f) { const k = num(p, 'fAmount', 1); for (const [key, v] of Object.entries(f.g)) g[key as keyof Grade] += (v as number) * k; }
  for (const a of ADJUST) g[a.key] += num(p, a.key, 0);
  return g;
}
export const isPlainGrade = (g: Grade) => Object.values(g).every((v) => Math.abs(v) < 1e-4);

/** CSS filter for the grade; temperature and fade need an SVG filter (`svg` = its matrix, or null). */
export function gradeCss(g: Grade, svgId: string): { css: string; matrix: string | null } {
  const parts: string[] = [];
  if (g.bright) parts.push(`brightness(${1 + g.bright})`);
  if (g.contrast) parts.push(`contrast(${Math.max(0, 1 + g.contrast)})`);
  if (g.sat) parts.push(`saturate(${Math.max(0, 1 + g.sat)})`);
  if (g.gray) parts.push(`grayscale(${clamp01(g.gray)})`);
  if (g.sepia) parts.push(`sepia(${clamp01(g.sepia)})`);
  if (g.hue) parts.push(`hue-rotate(${g.hue}deg)`);
  if (g.blurA) parts.push(`blur(${g.blurA}px)`);
  let matrix: string | null = null;
  if (g.temp || g.fade) {
    const t = g.temp * 0.18, f = clamp01(g.fade) * 0.35, k = 1 - f;
    matrix = [`${(1 + t) * k} 0 0 0 ${f}`, `0 ${k} 0 0 ${f}`, `0 0 ${(1 - t) * k} 0 ${f}`, '0 0 0 1 0'].join(' ');
    parts.unshift(`url(#${svgId})`);
  }
  return { css: parts.join(' '), matrix };
}

// ---------- masks ----------

export const MASKS = [
  { id: 'circle', label: 'Kruh' }, { id: 'ellipse', label: 'Elipsa' }, { id: 'rect', label: 'Obdĺžnik' }, { id: 'linear', label: 'Lineárna' },
  { id: 'band', label: 'Pás' }, { id: 'heart', label: 'Srdce' }, { id: 'star', label: 'Hviezda' },
];

const svgMask = (shape: string, size: number, feather: number, round: number) => {
  const pad = 50 + feather * 120, s = 1000;
  const body = shape === 'heart' ? '<path d="M500 880C220 680 80 520 80 330 80 180 200 80 330 80c80 0 140 40 170 100 30-60 90-100 170-100 130 0 250 100 250 250 0 190-140 350-420 550z"/>'
    : shape === 'star' ? '<path d="M500 60l130 280 300 30-225 205 65 300L500 720 230 875l65-300L70 370l300-30z"/>'
      : `<rect x="${(1 - size) * 500}" y="${(1 - size) * 500}" width="${size * 1000}" height="${size * 1000}" rx="${round * 5}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${s + pad * 2} ${s + pad * 2}" preserveAspectRatio="${shape === 'rect' ? 'none' : 'xMidYMid meet'}"><filter id="f"><feGaussianBlur stdDeviation="${feather * 60}"/></filter><g filter="url(#f)" fill="#000">${body}</g></svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
};

/** CSS mask for a picture or a video (empty when it has none). */
export function maskCss(p: Props): Record<string, string> {
  const m = str(p, 'mask');
  if (!m) return {};
  const size = num(p, 'maskSize', 0.8), f = num(p, 'feather', 0.1), rot = num(p, 'maskRot', 0);
  let img: string, sz = '100% 100%';
  if (m === 'circle' || m === 'ellipse') {
    const r = size * 100, fe = Math.max(0.1, f * 60);
    img = `radial-gradient(${m === 'circle' ? 'circle' : 'ellipse'} closest-side at 50% 50%, #000 ${Math.max(0, r - fe)}%, transparent ${r}%)`;
  } else if (m === 'linear') {
    const at = size * 100, fe = Math.max(0.1, f * 30);
    img = `linear-gradient(${180 + rot}deg, #000 ${at - fe}%, transparent ${at + fe}%)`;
  } else if (m === 'band') {
    const h = size * 50, fe = Math.max(0.1, f * 30);
    img = `linear-gradient(${180 + rot}deg, transparent ${50 - h - fe}%, #000 ${50 - h}%, #000 ${50 + h}%, transparent ${50 + h + fe}%)`;
  } else {
    img = svgMask(m, m === 'rect' ? size : 1, f, num(p, 'maskRound', 0));
    if (m !== 'rect') sz = `${size * 100}% ${size * 100}%`;
  }
  const inv = p.maskInv === true;
  return {
    WebkitMaskImage: inv ? `${img}, linear-gradient(#000, #000)` : img, maskImage: inv ? `${img}, linear-gradient(#000, #000)` : img,
    WebkitMaskSize: inv ? `${sz}, 100% 100%` : sz, maskSize: inv ? `${sz}, 100% 100%` : sz,
    WebkitMaskPosition: 'center', maskPosition: 'center', WebkitMaskRepeat: 'no-repeat', maskRepeat: 'no-repeat',
    ...(inv ? { WebkitMaskComposite: 'xor', maskComposite: 'exclude' } : {}),
  };
}

// ---------- effects (the 'effect' item) ----------

/** wrap = changes the layers under it; over = drawn over them */
export const EFFECTS: { id: string; label: string; kind: 'wrap' | 'over' }[] = [
  { id: 'vignette', label: 'Vinetácia', kind: 'over' },
  { id: 'grain', label: 'Zrno', kind: 'over' },
  { id: 'leak', label: 'Svetlo', kind: 'over' },
  { id: 'vhs', label: 'VHS', kind: 'over' },
  { id: 'dust', label: 'Prach', kind: 'over' },
  { id: 'bars', label: 'Kino pruhy', kind: 'over' },
  { id: 'strobe', label: 'Blesky do rytmu', kind: 'over' },
  { id: 'shake', label: 'Otrasy', kind: 'wrap' },
  { id: 'beatzoom', label: 'Zoom do rytmu', kind: 'wrap' },
  { id: 'push', label: 'Nájazd', kind: 'wrap' },
  { id: 'rgb', label: 'RGB posun', kind: 'wrap' },
  { id: 'glitch', label: 'Glitch', kind: 'wrap' },
  { id: 'blur', label: 'Rozostrenie', kind: 'wrap' },
  { id: 'bw', label: 'Čiernobiele', kind: 'wrap' },
];
export const effectKind = (id: string) => EFFECTS.find((e) => e.id === id)?.kind ?? 'over';
export { hash };
