// What every template is built from: fonts, the logo, the audio spectrum, the header and footer, and the helpers
// that say which caption and which word is being spoken at a given moment.
import React from 'react';
import { spring } from 'remotion';
import { useAudioData, visualizeAudio } from '@remotion/media-utils';
import { loadFont as loadInter } from '@remotion/google-fonts/Inter';
import { loadFont as loadAnton } from '@remotion/google-fonts/Anton';
import { FPS, sorted, speakerName, speakerOrder, type Caption, type ClipDoc } from '../doc';

// latin-ext: ľščťžýáíéúäôň
export const INTER = loadInter('normal', { weights: ['500', '700', '800', '900'], subsets: ['latin', 'latin-ext'] }).fontFamily;
export const ANTON = loadAnton('normal', { weights: ['400'], subsets: ['latin', 'latin-ext'] }).fontFamily;

export const RED = '#96120F';
export const RED_HOT = '#E5261C';

/** What Instagram covers on a 1080×1920 reel: nothing that must be read goes outside this box. */
export const SAFE = { top: 250, bottom: 1500, left: 70, right: 930 };
export const SAFE_CX = (SAFE.left + SAFE.right) / 2;
export const SAFE_W = SAFE.right - SAFE.left;

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

export interface SceneProps {
  doc: ClipDoc;
  /** time in the clip */
  ms: number;
  frame: number;
  /** 0..1 through the clip */
  progress: number;
  /** how loud each band is right now, low to high, 0..1 */
  bands: number[];
  /** the low end of it, 0..1: what the picture breathes with */
  bass: number;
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
export function useSpectrum(audioUrl: string, doc: ClipDoc, frame: number, ms: number) {
  const data = useAudioData(audioUrl);
  if (!data) return finish(fakeBands(doc, ms));
  const raw = visualizeAudio({ fps: FPS, frame, audioData: data, numberOfSamples: SAMPLES });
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

export { speakerName, sorted };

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

/** Station and show, centred at the top of the safe area. */
export const Header: React.FC<{ doc: ClipDoc; ink: string; dim: string; tile?: string; logo?: string }> = ({ doc, ink, dim, tile = RED, logo = '#fff' }) => (
  <div style={{ position: 'absolute', left: SAFE.left, width: SAFE_W, top: SAFE.top + 10, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 22 }}>
    <div style={{ width: 84, height: 84, borderRadius: 20, background: tile, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 10px 30px rgba(0,0,0,.25)', flexShrink: 0 }}>
      <Logo size={66} fill={logo} />
    </div>
    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <div style={{ fontFamily: INTER, fontWeight: 900, fontSize: 34, letterSpacing: 5, color: ink, lineHeight: 1.1 }}>RÁDIO TLIS</div>
      {doc.episode.show && <div style={{ fontFamily: INTER, fontWeight: 500, fontSize: 28, color: dim, lineHeight: 1.25, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 620 }}>{doc.episode.show}</div>}
    </div>
  </div>
);

/** Episode title and how far the clip is, at the bottom of the safe area. */
export const Footer: React.FC<{ doc: ClipDoc; progress: number; ink: string; track: string; bar: string }> = ({ doc, progress, ink, track, bar }) => (
  <div style={{ position: 'absolute', left: SAFE.left + 40, width: SAFE_W - 80, top: SAFE.bottom - 86 }}>
    <div style={{ fontFamily: INTER, fontWeight: 700, fontSize: 27, color: ink, textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginBottom: 16 }}>{doc.episode.title}</div>
    <div style={{ height: 8, borderRadius: 4, background: track, overflow: 'hidden' }}>
      <div style={{ height: '100%', width: `${clamp(progress) * 100}%`, background: bar, borderRadius: 4 }} />
    </div>
  </div>
);

export const Headline: React.FC<{ text: string; color: string; top: number }> = ({ text, color, top }) => (text.trim() ? (
  <div style={{ position: 'absolute', left: SAFE.left + 20, width: SAFE_W - 40, top, textAlign: 'center', fontFamily: ANTON, fontSize: fit(text, 74), lineHeight: 1.08, color, textTransform: 'uppercase', letterSpacing: 1 }}>{text}</div>
) : null);
