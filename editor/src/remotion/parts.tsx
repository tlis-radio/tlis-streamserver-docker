// What every layer is built from: fonts, the logo, the audio spectrum, and the helpers
// that say which caption and which word is being spoken at a given moment.
import React from 'react';
import { continueRender, delayRender, spring } from 'remotion';
import tlisFontUrl from './fonts/TLISfont-Regular.ttf';
import { useAudioData, visualizeAudio } from '@remotion/media-utils';
import { loadFont as loadInter } from '@remotion/google-fonts/Inter';
import { loadFont as loadAnton } from '@remotion/google-fonts/Anton';
import { loadFont as loadBebas } from '@remotion/google-fonts/BebasNeue';
import { loadFont as loadMontserrat } from '@remotion/google-fonts/Montserrat';
import { loadFont as loadOswald } from '@remotion/google-fonts/Oswald';
import { loadFont as loadPoppins } from '@remotion/google-fonts/Poppins';
import { loadFont as loadPlayfair } from '@remotion/google-fonts/PlayfairDisplay';
import { loadFont as loadCaveat } from '@remotion/google-fonts/Caveat';
import { loadFont as loadMono } from '@remotion/google-fonts/RobotoMono';
import { FPS, SAFE, SAFE_CX, SAFE_W, speakerName, speakerOrder, type Caption, type ClipDoc } from '../doc';

// latin-ext: ľščťžýáíéúäôň
export const INTER = loadInter('normal', { weights: ['500', '700', '800', '900'], subsets: ['latin', 'latin-ext'] }).fontFamily;
export const ANTON = loadAnton('normal', { weights: ['400'], subsets: ['latin', 'latin-ext'] }).fontFamily;
const LL: ('latin' | 'latin-ext')[] = ['latin', 'latin-ext'];

/** The radio's own font (one weight, has the Slovak letters). Captions are always in it. */
export const TLIS = 'TLISfont';
if (typeof document !== 'undefined' && typeof FontFace !== 'undefined') {
  const wait = delayRender('TLIS font');
  const face = new FontFace(TLIS, `url(${tlisFontUrl})`, { weight: '400', style: 'normal' });
  face.load().then((f) => { document.fonts.add(f); continueRender(wait); }, (e) => { console.error('TLIS font', e); continueRender(wait); });
}
/** Fonts a text can have: id → family and the weight it is drawn in. All of them have the Slovak letters. */
export const FONTS: Record<string, { family: string; weight: number }> = {
  tlis: { family: TLIS, weight: 400 },
  anton: { family: ANTON, weight: 400 },
  inter: { family: INTER, weight: 800 },
  bebas: { family: loadBebas('normal', { weights: ['400'], subsets: LL }).fontFamily, weight: 400 },
  montserrat: { family: loadMontserrat('normal', { weights: ['800'], subsets: LL }).fontFamily, weight: 800 },
  oswald: { family: loadOswald('normal', { weights: ['600'], subsets: LL }).fontFamily, weight: 600 },
  poppins: { family: loadPoppins('normal', { weights: ['700'], subsets: LL }).fontFamily, weight: 700 },
  playfair: { family: loadPlayfair('normal', { weights: ['700'], subsets: LL }).fontFamily, weight: 700 },
  caveat: { family: loadCaveat('normal', { weights: ['700'], subsets: LL }).fontFamily, weight: 700 },
  mono: { family: loadMono('normal', { weights: ['500'], subsets: LL }).fontFamily, weight: 500 },
};

export const RED = '#96120F';
export const RED_HOT = '#E5261C';

export { SAFE, SAFE_CX, SAFE_W };

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

export interface SceneProps {
  doc: ClipDoc;
  /** time in the clip */
  ms: number;
  frame: number;
  /** frames per second of what is drawn (30 in the editor, the export's own in a render) */
  fps: number;
  /** 0..1 through the clip */
  progress: number;
  /** how loud each band is right now, low to high, 0..1 */
  bands: number[];
  /** the low end of it, 0..1: what the picture breathes with */
  bass: number;
  /** uploaded media: asset id → address it can be loaded from right now */
  assets: Record<string, string>;
}

// ---------- the audio spectrum ----------

export const BANDS = 40;
const SAMPLES = 64;

/** Without audio (the template gallery) or before it is decoded: bars that move with the words of the captions. */
function fakeBands(doc: ClipDoc, ms: number): number[] {
  let e = 0;
  for (let k = 0; k < 4; k++) {
    const t = ms - k * 45;
    const c = doc.captions.find((x) => t >= x.start && t < x.end);
    const w = c?.words.find((x) => t >= x[1] && t < x[2]);
    e += w ? 0.55 + 0.45 * Math.sin(Math.PI * clamp((t - w[1]) / Math.max(1, w[2] - w[1]))) : c ? 0.22 : 0.05;
  }
  e /= 4;
  return Array.from({ length: BANDS }, (_, i) => clamp(e * (0.3 + 0.7 * Math.abs(Math.sin(i * 1.71 + ms * 0.0065 + Math.sin(i * 0.37) * 3))) * (1 - i / (BANDS * 1.6))));
}

const finish = (bands: number[]) => ({ bands, bass: clamp((bands[0] + bands[1] + bands[2] + bands[3]) / 4 * 1.25) });

export function fakeSpectrum(doc: ClipDoc, ms: number) {
  return finish(fakeBands(doc, ms));
}

/** The real thing, from the clip's own audio. Speech sits low and quiet in a spectrum, so the top is lifted. */
export function useSpectrum(audioUrl: string, doc: ClipDoc, frame: number, ms: number, fps = FPS) {
  const data = useAudioData(audioUrl);
  if (!data) return finish(fakeBands(doc, ms));
  const raw = visualizeAudio({ fps, frame, audioData: data, numberOfSamples: SAMPLES });
  return finish(Array.from({ length: BANDS }, (_, i) => clamp(Math.pow(raw[i] ?? 0, 0.5) * (1.15 + (2.6 * i) / BANDS))));
}

// ---------- captions ----------

export const captionAt = (doc: ClipDoc, ms: number): Caption | null => doc.captions.find((c) => ms >= c.start && ms < c.end) ?? null;

/** past = said, now = being said, next = still to come */
export const wordState = (w: [string, number, number], ms: number): 'past' | 'now' | 'next' => (ms >= w[2] ? 'past' : ms >= w[1] ? 'now' : 'next');

/** 0 → 1 as a caption comes on (a short spring, so it lands instead of blinking in). */
export const pop = (c: Caption, ms: number) => spring({ frame: ((ms - c.start) / 1000) * FPS, fps: FPS, config: { damping: 15, stiffness: 190, mass: 0.7 } });

/** Long text gets smaller letters, so a caption someone typed a whole sentence into still fits. */
export const fit = (text: string, big: number) => (text.length <= 22 ? big : text.length <= 44 ? big * 0.84 : text.length <= 80 ? big * 0.68 : big * 0.54);

// never white: the text itself is white, the colour is what tells the speakers apart
export const ON_DARK = ['#FFD447', '#6EE7F0', '#B8F26B', '#FF9DD2', '#FFB066', '#C4B5FD'];
export const ON_LIGHT = ['#96120F', '#1D4ED8', '#047857', '#7C3AED', '#B45309', '#0E7490'];

/** Each speaker keeps one colour through the clip, in the order they first speak. */
export function speakerColor(doc: ClipDoc, speaker: string | null, palette: string[]) {
  const i = speaker ? speakerOrder(doc).indexOf(speaker) : 0;
  return palette[Math.max(0, i) % palette.length];
}

export { speakerName };

// ---------- pieces ----------

const LOGO = [
  'M736.1,523.6c0-2.1,0-8.6,0-8.6s-5.4,2.7-7.7,3.9L666,550.7c-4.2,2.2-7.7,0-7.7-4.7l0-169.2c0-4.8,3.5-10.4,7.7-12.6l116.5-59.6c4.2-2.2,7.7,0,7.7,4.7v43.5c0,4.8-3.5,10.4-7.7,12.6l-62.4,31.8c-2.2,1.1-7.7,3.9-7.7,3.9s0,6.4,0,8.6v47.8c0,2.3,0,8.6,0,8.6s5.5-2.8,7.7-3.9l62.4-31.8c4.2-2.2,7.7,0,7.7,4.7V596c0,4.8-3.5,10.4-7.7,12.6L212.9,899.1c-4.2,2.2-7.7,0-7.7-4.7v-43.6c0-4.8,3.5-10.4,7.7-12.6l515.5-262.9c2.2-1.1,7.7-3.9,7.7-3.9s0-6.3,0-8.6V523.6z',
  'M621.6,600.8c0,4.8-3.5,10.4-7.7,12.6l-38.8,19.7c-4.2,2.2-7.7,0-7.7-4.7V422.9c0-4.8,3.5-10.4,7.7-12.6l38.8-19.7c4.2-2.2,7.7,0,7.7,4.7V600.8z',
  'M467.5,627l62.4-31.7c4.2-2.2,7.7,0,7.7,4.7l0,43.5c0,4.8-3.5,10.4-7.7,12.6L421,711.5c-4.2,2.2-7.7,0-7.7-4.7V501.4c0-4.8,3.5-10.4,7.7-12.6l38.8-19.6c4.2-2.1,7.7,0,7.7,4.7L467.5,627z',
  'M315.3,522.5L248,556.7c-4.2,2.2-7.7,0-7.7-4.7v-43.5c0-4.8,3.5-10.4,7.7-12.6l619-315.1c4.2-2.2,7.7,0,7.7,4.7v43.5c0,4.8-3.6,10.2-7.9,12.4L369.5,494.9v234.5c0,4.8-3.6,10.4-7.8,12.5l-38.8,19.8c-4.2,2.2-7.6,0-7.5-4.7L315.3,522.5z',
];

/** The TLIS mark. As <g> it can sit inside another svg (give it x, y and size there). */
export const LogoPaths: React.FC<{ fill?: string }> = ({ fill = '#fff' }) => <>{LOGO.map((d) => <path key={d.slice(0, 12)} d={d} fill={fill} fillRule="evenodd" clipRule="evenodd" />)}</>;
export const Logo: React.FC<{ size: number; fill?: string; style?: React.CSSProperties }> = ({ size, fill, style }) => (
  <svg viewBox="150 130 780 800" width={size} height={size} style={style}><LogoPaths fill={fill} /></svg>
);

/** Dark text needs the darker set of speaker colours, light text the bright one. */
export function isDark(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return false;
  const n = parseInt(m[1], 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255 < 0.5;
}
