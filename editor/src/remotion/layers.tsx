// How each kind of item is drawn. A clip is its tracks painted bottom to top, and on each track the item that is on
// at that moment (see Layers at the end); every item reads its own settings from `p`. The settings a person can
// change are listed in app/fields.ts: a key added here needs a line there to become editable. Where an item sits
// (x, y, scale, rotation, opacity) is applied around it by Placed, the same for every kind.
//
//   background  eter (moving red light) · vlna (black, red glow, grid) · citat (paper) · solid · gradient
//   visualizer  the clip's real audio: ring (around the logo) · bars (mirrored wall) · line (thin row)
//   header      station mark and the show's name
//   captions    bold (spoken word in the speaker's colour) · reveal (words appear as said) · marker (highlighter)
//   text        any text, anywhere, for any stretch of time
//   progress    episode title and a bar that fills up
//   image       an uploaded picture · video: an uploaded video · audio: an uploaded sound (heard, not seen)
//   shape       rectangle, circle, triangle, star, heart, arrow, line
//   effect      vignette, grain, light leak, VHS, … over what is under it; shake, zoom, glitch, … of what is under it
// How things come on and go off, move in a loop, change speed and colour, are masked or keyed: see ../fx.ts.
import React, { useCallback, useRef } from 'react';
import { AbsoluteFill, Audio, Freeze, Img, OffthreadVideo, Sequence, random } from 'remotion';
import { HEIGHT, WIDTH, boxOf, fxOf, keyValue, propsAt, type Caption, type ClipDoc, type Item, type ItemType, type Props } from '../doc';
import { ANIMS, easeOut, effectKind, gradeCss, gradeOf, hash, isPlainGrade, lookAt, maskCss, sourceSec, type Look } from '../fx';
import {
  ANTON, BANDS, FONTS, INTER, TLIS, Logo, LogoPaths, ON_DARK, ON_LIGHT, RED, RED_HOT, SAFE, SAFE_CX, SAFE_W,
  captionAt, clamp, fit, isDark, pop, speakerColor, speakerName, wordState, type SceneProps,
} from './parts';

/** an item, or the captions track standing in for one */
type Layer = { id: string; start: number; p: Props; kf?: Item['kf'] };
/** look/local/len/tail: the item's motion at this moment, ms since it started, its length, ms it goes on under the next */
type LP = { layer: Layer; s: SceneProps; look?: Look; local?: number; len?: number; tail?: number };
const n = (l: Layer, k: string, d: number) => (typeof l.p[k] === 'number' ? (l.p[k] as number) : d);
const t = (l: Layer, k: string, d: string) => (typeof l.p[k] === 'string' ? (l.p[k] as string) : d);
const b = (l: Layer, k: string, d: boolean) => (typeof l.p[k] === 'boolean' ? (l.p[k] as boolean) : d);

// ---------------------------------------------------------------- background

const Background: React.FC<LP> = ({ layer, s }) => {
  const style = t(layer, 'style', 'solid');
  const sec = s.ms / 1000;
  const { bass } = s;
  if (style === 'eter') {
    // slow lights that drift on their own paths; where two meet, the red burns brighter (screen blend)
    const lights = [
      { c: '#E5261C', z: 1250, x: 0.5 + 0.42 * Math.sin(sec * 0.21), y: 0.3 + 0.2 * Math.cos(sec * 0.17), o: 0.6 },
      { c: '#FF5A36', z: 980, x: 0.5 + 0.45 * Math.cos(sec * 0.16 + 1.3), y: 0.72 + 0.2 * Math.sin(sec * 0.23 + 0.6), o: 0.42 },
      { c: '#96120F', z: 1500, x: 0.5 + 0.35 * Math.sin(sec * 0.12 + 2.4), y: 0.52 + 0.3 * Math.sin(sec * 0.14 + 4), o: 0.75 },
      { c: '#FF2D55', z: 820, x: 0.5 + 0.5 * Math.sin(sec * 0.27 + 5), y: 0.12 + 0.12 * Math.cos(sec * 0.3), o: 0.28 },
      { c: '#FF8A3D', z: 700, x: 0.5 + 0.5 * Math.cos(sec * 0.19 + 3.3), y: 0.92 + 0.1 * Math.sin(sec * 0.26), o: 0.22 },
    ];
    const cy = 770;
    return (
      <AbsoluteFill style={{ background: 'linear-gradient(165deg, #2A0504 0%, #5E0B09 42%, #170202 100%)', overflow: 'hidden' }}>
        {lights.map((l, i) => (
          <div key={i} style={{ position: 'absolute', width: l.z, height: l.z, left: l.x * WIDTH - l.z / 2, top: l.y * HEIGHT - l.z / 2, opacity: l.o * (0.85 + bass * 0.3), background: `radial-gradient(circle, ${l.c} 0%, ${l.c}00 66%)`, mixBlendMode: 'screen' }} />
        ))}
        <div style={{
          position: 'absolute', width: 2400, height: 2400, left: SAFE_CX - 1200, top: cy - 1200, opacity: 0.1 + bass * 0.14,
          background: 'repeating-conic-gradient(from 0deg, rgba(255,255,255,.9) 0deg 3deg, rgba(255,255,255,0) 3deg 15deg)', transform: `rotate(${sec * 5}deg)`, mixBlendMode: 'overlay',
          WebkitMaskImage: 'radial-gradient(circle, #000 8%, rgba(0,0,0,.5) 28%, transparent 60%)', maskImage: 'radial-gradient(circle, #000 8%, rgba(0,0,0,.5) 28%, transparent 60%)',
        }} />
        <svg width={WIDTH} height={HEIGHT} style={{ position: 'absolute', inset: 0 }}>
          {[0, 1, 2, 3].map((i) => {
            const p = (sec * 0.22 + i / 4) % 1;
            return <circle key={i} cx={SAFE_CX} cy={cy} r={210 + p * 900} fill="none" stroke="#fff" strokeWidth={3 - p * 2} opacity={(1 - p) * (0.16 + bass * 0.14)} />;
          })}
        </svg>
        {Array.from({ length: 44 }, (_, i) => {
          const y = 1 - ((sec * (0.018 + random(`s${i}`) * 0.04) + random(`y${i}`)) % 1);
          const x = random(`x${i}`) + 0.03 * Math.sin(sec * (0.3 + random(`w${i}`)) + i);
          const z = 4 + random(`z${i}`) * 9;
          return <div key={i} style={{ position: 'absolute', left: x * WIDTH, top: y * HEIGHT, width: z, height: z, borderRadius: z, background: '#fff', opacity: (0.08 + random(`o${i}`) * 0.26) * Math.sin(Math.PI * y) }} />;
        })}
        <AbsoluteFill style={{ background: 'radial-gradient(ellipse at 50% 42%, rgba(0,0,0,0) 38%, rgba(0,0,0,.62) 100%)' }} />
      </AbsoluteFill>
    );
  }
  if (style === 'vlna') {
    return (
      <AbsoluteFill style={{ background: '#08080A', overflow: 'hidden' }}>
        <div style={{ position: 'absolute', width: 1700, height: 1700, left: WIDTH / 2 - 850 + Math.sin(sec * 0.3) * 260, top: -90 + Math.cos(sec * 0.24) * 160, background: `radial-gradient(circle, ${RED_HOT} 0%, rgba(229,38,28,0) 62%)`, opacity: 0.3 + bass * 0.3 }} />
        <div style={{ position: 'absolute', inset: -120, backgroundImage: 'linear-gradient(rgba(255,255,255,.055) 2px, transparent 2px), linear-gradient(90deg, rgba(255,255,255,.055) 2px, transparent 2px)', backgroundSize: '120px 120px', transform: `translate(${(sec * 14) % 120}px, ${(sec * 22) % 120}px)` }} />
        <AbsoluteFill style={{ background: 'radial-gradient(ellipse at 50% 42%, rgba(0,0,0,0) 30%, rgba(0,0,0,.8) 100%)' }} />
      </AbsoluteFill>
    );
  }
  if (style === 'citat') {
    return (
      <AbsoluteFill style={{ background: '#F4EEE6', overflow: 'hidden' }}>
        <div style={{ position: 'absolute', inset: -300, background: 'repeating-linear-gradient(115deg, rgba(150,18,15,.055) 0 70px, rgba(150,18,15,0) 70px 190px)', transform: `translateX(${(sec * 26) % 210}px)` }} />
        <div style={{ position: 'absolute', width: 1100, height: 1100, left: -380 + Math.sin(sec * 0.2) * 120, top: -260 + Math.cos(sec * 0.17) * 90, background: 'radial-gradient(circle, rgba(229,38,28,.3) 0%, rgba(229,38,28,0) 65%)' }} />
        <div style={{ position: 'absolute', width: 1300, height: 1300, left: 380 + Math.cos(sec * 0.15) * 140, top: 1050 + Math.sin(sec * 0.22) * 110, background: 'radial-gradient(circle, rgba(150,18,15,.24) 0%, rgba(150,18,15,0) 65%)' }} />
      </AbsoluteFill>
    );
  }
  const color = t(layer, 'color', '#000000');
  if (style === 'gradient') {
    const a = 150 + Math.sin(sec * 0.25) * 25;
    return <AbsoluteFill style={{ background: `linear-gradient(${a}deg, ${color} 0%, ${t(layer, 'color2', '#000000')} 100%)` }} />;
  }
  return <AbsoluteFill style={{ background: color }} />;
};

// ---------------------------------------------------------------- visualizer

const Visualizer: React.FC<LP> = ({ layer, s }) => {
  const style = t(layer, 'style', 'bars');
  const cy = n(layer, 'y', 760), k = n(layer, 'size', 1), color = t(layer, 'color', RED_HOT);
  const { bands, bass } = s;
  const band = (d: number, trim: number) => bands[Math.min(BANDS - 1, Math.round(d * (BANDS - trim)))] ?? 0;
  if (style === 'ring') {
    // the spectrum bent into a ring: lows at the top, mirrored left and right
    const count = 96, r = 168 * k * (1 + bass * 0.07), max = 150 * k;
    return (
      <svg width={WIDTH} height={HEIGHT} style={{ position: 'absolute', inset: 0, filter: `drop-shadow(0 0 22px ${color}99)` }}>
        {Array.from({ length: count }, (_, i) => {
          const half = i < count / 2 ? i : count - 1 - i;
          const v = band(half / (count / 2 - 1), 6);
          const a = (i / count) * Math.PI * 2 - Math.PI / 2 + Math.PI / count;
          const r0 = r + 22 * k, r1 = r0 + 10 * k + v * max;
          return <line key={i} x1={SAFE_CX + Math.cos(a) * r0} y1={cy + Math.sin(a) * r0} x2={SAFE_CX + Math.cos(a) * r1} y2={cy + Math.sin(a) * r1} stroke={color} strokeWidth={8 * k} strokeLinecap="round" opacity={0.55 + v * 0.45} />;
        })}
        {b(layer, 'logo', true) && (
          <>
            <defs><radialGradient id={`disc-${layer.id}`} cx="35%" cy="28%" r="85%"><stop offset="0%" stopColor="#D8241A" /><stop offset="100%" stopColor="#6B0B09" /></radialGradient></defs>
            <circle cx={SAFE_CX} cy={cy} r={r} fill={`url(#disc-${layer.id})`} stroke="#fff" strokeWidth={7 * k} />
            <svg x={SAFE_CX - r * 0.745} y={cy - r * 0.76} width={r * 1.49} height={r * 1.49} viewBox="150 130 780 800"><LogoPaths /></svg>
          </>
        )}
      </svg>
    );
  }
  if (style === 'line') {
    const count = 40;
    return (
      <div style={{ position: 'absolute', left: SAFE.left + 40, width: SAFE_W - 80, top: cy - 48 * k, height: 96 * k, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        {Array.from({ length: count }, (_, i) => {
          const v = band(Math.abs(i - (count - 1) / 2) / ((count - 1) / 2), 8);
          return <div key={i} style={{ width: 9, height: (8 + v * 88) * k, borderRadius: 5, background: color, opacity: 0.35 + v * 0.65 }} />;
        })}
      </div>
    );
  }
  // bars mirrored from the middle out: the lows in the centre
  const count = 34, gap = 9, w = (SAFE_W - 60 - gap * (count - 1)) / count, maxH = 250 * k;
  return (
    <div style={{ position: 'absolute', left: SAFE.left + 30, top: cy - maxH, height: maxH * 2, width: SAFE_W - 60, display: 'flex', alignItems: 'center', gap, filter: `drop-shadow(0 0 26px ${color}8C)` }}>
      {Array.from({ length: count }, (_, i) => {
        const d = Math.abs(i - (count - 1) / 2) / ((count - 1) / 2);
        return <div key={i} style={{ width: w, height: 14 + band(d, 8) * (maxH * 2 - 14) * (1 - d * 0.35), borderRadius: w, background: `linear-gradient(180deg, ${color} 0%, ${color} 45%, ${color}AA 100%)` }} />;
      })}
    </div>
  );
};

// ---------------------------------------------------------------- header, progress, text

const Header: React.FC<LP> = ({ layer, s }) => {
  const ink = t(layer, 'color', '#FFFFFF');
  const tile = t(layer, 'tile', 'red');
  return (
    <div style={{ position: 'absolute', left: SAFE.left, width: SAFE_W, top: n(layer, 'y', 302) - 42, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 22 }}>
      <div style={{ width: 84, height: 84, borderRadius: 20, background: tile === 'dark' ? 'rgba(0,0,0,.28)' : tile === 'none' ? 'transparent' : RED, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: tile === 'none' ? 'none' : '0 10px 30px rgba(0,0,0,.25)', flexShrink: 0 }}>
        <Logo size={66} fill={tile === 'none' ? ink : '#fff'} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <div style={{ fontFamily: INTER, fontWeight: 900, fontSize: 34, letterSpacing: 5, color: ink, lineHeight: 1.1 }}>RÁDIO TLIS</div>
        {s.doc.episode?.show && <div style={{ fontFamily: INTER, fontWeight: 500, fontSize: 28, color: ink, opacity: 0.7, lineHeight: 1.25, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 620 }}>{s.doc.episode.show}</div>}
      </div>
    </div>
  );
};

const Progress: React.FC<LP> = ({ layer, s }) => {
  const color = t(layer, 'color', '#FFFFFF'), ink = t(layer, 'ink', '#FFFFFF');
  return (
    <div style={{ position: 'absolute', left: SAFE.left + 40, width: SAFE_W - 80, top: n(layer, 'y', 1450) - 36 }}>
      {b(layer, 'title', true) && s.doc.episode && <div style={{ fontFamily: INTER, fontWeight: 700, fontSize: 27, color: ink, opacity: 0.85, textAlign: 'center', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginBottom: 16 }}>{s.doc.episode.title}</div>}
      <div style={{ height: 8, borderRadius: 4, background: `${ink}33`, overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${clamp(s.progress) * 100}%`, background: color, borderRadius: 4 }} />
      </div>
    </div>
  );
};

/** #RRGGBB + 0..1 → rgba() */
export const rgba = (hex: string, a: number) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const v = parseInt(m[1], 16);
  return `rgba(${v >> 16}, ${(v >> 8) & 255}, ${v & 255}, ${clamp(a)})`;
};

const TextLayer: React.FC<LP> = ({ layer, s, look }) => {
  const size = n(layer, 'size', 74);
  const inMs = s.ms - layer.start;
  const font = FONTS[t(layer, 'font', 'anton')] ?? FONTS.anton;
  const raw = t(layer, 'text', '');
  // typewriter / word by word: only what has been "typed" so far; the rest keeps its place, unseen
  let shown = raw, rest = '';
  if (look?.revealBy && look.reveal < 1) {
    if (look.revealBy === 'char') { const k = Math.round(raw.length * look.reveal); shown = raw.slice(0, k); rest = raw.slice(k); }
    else { const parts = raw.split(/(\s+)/), words = parts.filter((x) => x.trim()).length, k = Math.round(words * look.reveal); let seen = 0, i = 0; for (; i < parts.length; i++) { if (parts[i].trim()) { if (seen >= k) break; seen++; } } shown = parts.slice(0, i).join(''); rest = parts.slice(i).join(''); }
  }
  const stroke = n(layer, 'strokeW', 0), bg = t(layer, 'bg', '');
  const span = (front: boolean): React.CSSProperties => ({
    gridArea: '1 / 1',
    WebkitTextStroke: !front && stroke ? `${stroke * 2}px ${t(layer, 'strokeC', '#000000')}` : undefined,
    color: front ? t(layer, 'color', '#FFFFFF') : stroke ? t(layer, 'strokeC', '#000000') : 'transparent',
    textShadow: !front && b(layer, 'shadow', false) ? `0 ${size * 0.06}px ${size * 0.3}px ${rgba(t(layer, 'shadowC', '#000000'), 0.75)}` : undefined,
  });
  const inner = (front: boolean) => (
    <span style={{
      background: !front && bg ? rgba(bg, n(layer, 'bgA', 1)) : undefined, padding: bg ? `${size * 0.06}px ${size * 0.22}px` : undefined, borderRadius: n(layer, 'bgR', 14),
      boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone',
    }}>{shown}<span style={{ opacity: 0 }}>{rest}</span></span>
  );
  return (
    <div style={{
      position: 'absolute', left: SAFE.left, width: SAFE_W, top: n(layer, 'y', 480), transform: 'translateY(-50%)', textAlign: t(layer, 'align', 'center') as React.CSSProperties['textAlign'], whiteSpace: 'pre-wrap',
      fontFamily: font.family, fontWeight: font.weight, fontStyle: b(layer, 'italic', false) ? 'italic' : 'normal', fontSize: size, lineHeight: n(layer, 'lineH', 1.08), letterSpacing: n(layer, 'spacing', 1),
      textTransform: b(layer, 'upper', true) ? 'uppercase' : 'none',
      // texts made before ways in existed came on with a short fade; they still do
      opacity: layer.p.inT === undefined && layer.start > 0 ? clamp(inMs / 200) : 1,
      display: 'grid',
    }}>
      <div style={span(false)}>{inner(false)}</div>
      <div style={span(true)}>{inner(true)}</div>
    </div>
  );
};

// ---------------------------------------------------------------- shapes

const Shape: React.FC<LP> = ({ layer }) => {
  const w = n(layer, 'w', 400), h = n(layer, 'h', 400), sw = n(layer, 'strokeW', 0);
  const fill = b(layer, 'noFill', false) ? 'none' : t(layer, 'fill', '#E5261C'), stroke = sw ? t(layer, 'stroke', '#FFFFFF') : 'none';
  const shape = t(layer, 'shape', 'rect');
  const i = sw / 2, W = w - sw, H = h - sw;
  const poly = (pts: [number, number][]) => pts.map(([x, y]) => `${i + x * W},${i + y * H}`).join(' ');
  const star = Array.from({ length: 10 }, (_, k) => { const a = -Math.PI / 2 + (k * Math.PI) / 5, r = k % 2 ? 0.4 : 1; return [0.5 + 0.5 * r * Math.cos(a), 0.52 + 0.5 * r * Math.sin(a)] as [number, number]; });
  return (
    <svg width={w} height={h} style={{ position: 'absolute', left: WIDTH / 2 - w / 2, top: n(layer, 'y', HEIGHT / 2) - h / 2, overflow: 'visible' }}>
      {shape === 'circle' ? <ellipse cx={w / 2} cy={h / 2} rx={W / 2} ry={H / 2} fill={fill} stroke={stroke} strokeWidth={sw} />
        : shape === 'tri' ? <polygon points={poly([[0.5, 0], [1, 1], [0, 1]])} fill={fill} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" />
          : shape === 'star' ? <polygon points={poly(star)} fill={fill} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" />
            : shape === 'arrow' ? <polygon points={poly([[0, 0.35], [0.6, 0.35], [0.6, 0.08], [1, 0.5], [0.6, 0.92], [0.6, 0.65], [0, 0.65]])} fill={fill} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" />
              : shape === 'heart' ? <path transform={`translate(${i} ${i}) scale(${W / 1000} ${H / 1000})`} d="M500 950C200 730 20 560 20 340 20 160 160 40 310 40c90 0 160 45 190 110 30-65 100-110 190-110 150 0 290 120 290 300 0 220-180 390-480 610z" fill={fill} stroke={stroke} strokeWidth={sw * 1000 / Math.max(1, W)} />
                : shape === 'line' ? <rect x={0} y={h / 2 - Math.max(2, sw || 8) / 2} width={w} height={Math.max(2, sw || 8)} rx={Math.max(2, sw || 8) / 2} fill={t(layer, 'fill', '#E5261C')} />
                  : <rect x={i} y={i} width={W} height={H} rx={n(layer, 'radius', 0)} fill={fill} stroke={stroke} strokeWidth={sw} />}
    </svg>
  );
};

// ---------------------------------------------------------------- effects drawn over what is under them

const EffectOver: React.FC<LP> = ({ layer, s, look }) => {
  const k = n(layer, 'amount', 0.6) * (look?.opacity ?? 1);
  const sec = s.ms / 1000;
  switch (t(layer, 'style', 'vignette')) {
    case 'vignette': return <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 50%, rgba(0,0,0,0) ${62 - k * 30}%, rgba(0,0,0,${0.35 + k * 0.6}) 100%)` }} />;
    case 'grain': return (
      <AbsoluteFill style={{ opacity: k * 0.55, mixBlendMode: 'overlay' }}>
        <svg width={WIDTH} height={HEIGHT}><filter id={`n-${layer.id}`}><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves={2} seed={s.frame % 12} /><feColorMatrix type="saturate" values="0" /></filter><rect width="100%" height="100%" filter={`url(#n-${layer.id})`} /></svg>
      </AbsoluteFill>
    );
    case 'leak': return (
      <AbsoluteFill style={{ mixBlendMode: 'screen', opacity: k }}>
        <div style={{ position: 'absolute', width: 1400, height: 1400, left: -500 + Math.sin(sec * 0.6) * 300, top: 200 + Math.cos(sec * 0.4) * 400, background: 'radial-gradient(circle, rgba(255,140,60,.75) 0%, rgba(255,60,40,0) 65%)' }} />
        <div style={{ position: 'absolute', width: 1100, height: 1100, left: 500 + Math.cos(sec * 0.5) * 260, top: -300 + Math.sin(sec * 0.7) * 300, background: 'radial-gradient(circle, rgba(255,210,120,.6) 0%, rgba(255,120,60,0) 65%)' }} />
      </AbsoluteFill>
    );
    case 'vhs': return (
      <AbsoluteFill style={{ opacity: k }}>
        <AbsoluteFill style={{ background: 'repeating-linear-gradient(0deg, rgba(0,0,0,.28) 0 3px, rgba(0,0,0,0) 3px 7px)' }} />
        <div style={{ position: 'absolute', left: 0, width: WIDTH, height: 140, top: ((sec * 380) % (HEIGHT + 300)) - 150, background: 'linear-gradient(rgba(255,255,255,0), rgba(255,255,255,.12), rgba(255,255,255,0))' }} />
        <div style={{ position: 'absolute', left: 60, top: 90, fontFamily: 'monospace', fontSize: 54, color: '#fff', textShadow: '3px 0 #f0f, -3px 0 #0ff' }}>▶ PLAY</div>
      </AbsoluteFill>
    );
    case 'dust': return (
      <AbsoluteFill style={{ opacity: k }}>
        {Array.from({ length: 60 }, (_, i) => {
          const y = 1 - ((sec * (0.02 + random(`dy${i}`) * 0.05) + random(`dyy${i}`)) % 1);
          const z = 3 + random(`dz${i}`) * 8;
          return <div key={i} style={{ position: 'absolute', left: (random(`dx${i}`) + 0.02 * Math.sin(sec + i)) * WIDTH, top: y * HEIGHT, width: z, height: z, borderRadius: z, background: '#fff', opacity: 0.15 + random(`do${i}`) * 0.5 }} />;
        })}
      </AbsoluteFill>
    );
    case 'bars': { const hgt = 60 + 260 * k; return <><div style={{ position: 'absolute', left: 0, top: 0, width: WIDTH, height: hgt, background: '#000' }} /><div style={{ position: 'absolute', left: 0, bottom: 0, width: WIDTH, height: hgt, background: '#000' }} /></>; }
    case 'strobe': return <AbsoluteFill style={{ background: '#fff', opacity: Math.pow(s.bass, 4) * k }} />;
  }
  return null;
};

/** An effect that changes everything on the layers under it (shake, zoom with the beat, …). Always in the tree, so
 *  what is under it never mounts again when it starts or stops. */
const Wrap: React.FC<{ item: Item; s: SceneProps; children: React.ReactNode }> = ({ item, s, children }) => {
  const local = s.ms - item.start, len = item.end - item.start;
  let style: React.CSSProperties | undefined;
  if (local >= 0 && local < len) {
    const look = lookAt(item.p, local, len, 0, s.bass, null, WIDTH, HEIGHT, fxOf(item));
    const k = (typeof item.p.amount === 'number' ? item.p.amount : 0.6) * look.opacity;
    const f = Math.floor(s.ms / 33);
    switch (item.p.style) {
      case 'shake': style = { transform: `translate(${(hash(f) - 0.5) * 70 * k}px, ${(hash(f + 7) - 0.5) * 70 * k}px) rotate(${(hash(f + 3) - 0.5) * 3 * k}deg)` }; break;
      case 'beatzoom': style = { transform: `scale(${1 + 0.16 * s.bass * k})` }; break;
      case 'push': style = { transform: `scale(${1 + 0.25 * k * (local / Math.max(1, len))})` }; break;
      case 'rgb': style = { filter: `drop-shadow(${14 * k}px 0 0 rgba(255,0,60,.65)) drop-shadow(${-14 * k}px 0 0 rgba(0,255,255,.6))` }; break;
      case 'glitch': {
        const burst = hash(Math.floor(s.ms / 180)) < 0.35 * k + 0.1;
        style = burst ? { transform: `translate(${(hash(f) - 0.5) * 140 * k}px, 0) skewX(${(hash(f + 5) - 0.5) * 12 * k}deg)`, filter: `hue-rotate(${hash(f + 2) * 180 * k}deg) drop-shadow(${12 * k}px 0 0 rgba(255,0,80,.7)) drop-shadow(${-12 * k}px 0 0 rgba(0,255,255,.7))` } : undefined;
        break;
      }
      case 'blur': style = { filter: `blur(${24 * k}px)` }; break;
      case 'bw': style = { filter: `grayscale(${k})` }; break;
    }
  }
  return <AbsoluteFill style={style}>{children}</AbsoluteFill>;
};

// ---------------------------------------------------------------- captions

/** The name of whoever speaks, above the caption, in their colour. Just the name: no pill, no dot, no frame. */
const Name: React.FC<{ doc: ClipDoc; c: Caption; color: string; shadow: boolean }> = ({ doc, c, color, shadow }) => {
  const name = speakerName(doc, c.speaker);
  if (!name) return null;
  return <div style={{ textAlign: 'center', marginBottom: 14, fontFamily: TLIS, fontWeight: 400, fontSize: 38, letterSpacing: 4, textTransform: 'uppercase', lineHeight: 1.1, color, textShadow: shadow ? '0 3px 16px rgba(0,0,0,.55)' : 'none' }}>{name}</div>;
};

const Captions: React.FC<LP> = ({ layer, s }) => {
  const { doc, ms } = s;
  const c = captionAt(doc, ms);
  if (!c) return null;
  const style = t(layer, 'style', 'bold');
  const ink = t(layer, 'color', '#FFFFFF');
  const dark = isDark(ink);
  const color = speakerColor(doc, c.speaker, dark ? ON_LIGHT : ON_DARK);
  const size = fit(c.text, n(layer, 'size', 88));
  const upper = b(layer, 'upper', true);
  const p = pop(c, ms);
  const box: React.CSSProperties = { position: 'absolute', left: SAFE.left, width: SAFE_W, top: n(layer, 'y', 1215) - 200, height: 400, display: 'flex', flexDirection: 'column', justifyContent: 'center', opacity: clamp(p * 1.6) };
  const name = b(layer, 'names', true) ? <Name doc={doc} c={c} color={color} shadow={!dark} /> : null;
  const words = c.words.length ? c.words : [[c.text, c.start, c.end] as [string, number, number]];

  if (style === 'marker') {
    return (
      <div style={{ ...box, transform: `translateY(${(1 - p) * 20}px)` }}>
        {name}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: 10, rowGap: 10, fontFamily: TLIS, fontWeight: 400, fontSize: size, lineHeight: 1.12, letterSpacing: 0, textTransform: upper ? 'uppercase' : 'none' }}>
          {words.map((x, i) => {
            const st = wordState(x, ms);
            return <span key={i} style={{ padding: '2px 12px', borderRadius: 14, color: st === 'now' ? (dark ? '#fff' : '#111') : ink, background: st === 'now' ? color : 'transparent', opacity: st === 'next' ? 0.42 : 1, display: 'inline-block' }}>{x[0]}</span>;
          })}
        </div>
      </div>
    );
  }
  if (style === 'box') {
    // each caption on its own dark box, the word being said in the speaker's colour
    return (
      <div style={{ ...box, transform: `translateY(${(1 - p) * 20}px)` }}>
        {name}
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <div style={{ background: dark ? 'rgba(255,255,255,.88)' : 'rgba(10,10,12,.78)', borderRadius: 22, padding: '14px 28px', display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: 18, rowGap: 2, fontFamily: TLIS, fontWeight: 400, fontSize: size * 0.9, lineHeight: 1.15, textTransform: upper ? 'uppercase' : 'none' }}>
            {words.map((x, i) => <span key={i} style={{ color: wordState(x, ms) === 'now' ? color : ink }}>{x[0]}</span>)}
          </div>
        </div>
      </div>
    );
  }
  if (style === 'outline') {
    return (
      <div style={{ ...box, transform: `scale(${0.9 + p * 0.1})` }}>
        {name}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: 22, rowGap: 4, fontFamily: TLIS, fontWeight: 400, fontSize: size * 1.05, lineHeight: 1.1, textTransform: upper ? 'uppercase' : 'none', letterSpacing: 1 }}>
          {words.map((x, i) => {
            const st = wordState(x, ms);
            return <span key={i} style={{ color: st === 'now' ? color : 'transparent', WebkitTextStroke: `4px ${st === 'now' ? color : ink}`, display: 'inline-block', transform: st === 'now' ? 'scale(1.08)' : 'none' }}>{x[0]}</span>;
          })}
        </div>
      </div>
    );
  }
  if (style === 'reveal') {
    return (
      <div style={box}>
        {name}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: 24, rowGap: 2, fontFamily: TLIS, fontWeight: 400, fontSize: size, lineHeight: 1.1, textTransform: upper ? 'uppercase' : 'none', letterSpacing: 1 }}>
          {words.map((x, i) => {
            const st = wordState(x, ms);
            return <span key={i} style={{ color: st === 'now' ? color : ink, opacity: st === 'next' ? 0.14 : 1, transform: `translateY(${st === 'next' ? 16 : (1 - clamp((ms - x[1]) / 110)) * 16}px)`, display: 'inline-block' }}>{x[0]}</span>;
          })}
        </div>
      </div>
    );
  }
  if (style === 'tlis') {
    // the radio's reels rules (Edits app look): capitals in TLISfont with a hard black edge, no motion; words said
    // so far are white, the rest of the line light grey
    // a thin black outline, then a solid black block shadow stepping down-right (like the letters stand out of the
    // picture), then a soft shade under it
    const k = size / 80;
    const block = Array.from({ length: 7 }, (_, i) => `${((i + 1) * k).toFixed(1)}px ${((i + 1) * k).toFixed(1)}px 0 #000`).join(', ');
    const edge = `-${(1.5 * k).toFixed(1)}px -${(1.5 * k).toFixed(1)}px 0 #000, ${(1.5 * k).toFixed(1)}px -${(1.5 * k).toFixed(1)}px 0 #000, -${(1.5 * k).toFixed(1)}px ${(1.5 * k).toFixed(1)}px 0 #000, ${block}, 0 ${(10 * k).toFixed(0)}px ${(18 * k).toFixed(0)}px rgba(0,0,0,.5)`;
    return (
      <div style={box}>
        {name}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: 18, rowGap: 0, fontFamily: TLIS, fontWeight: 400, fontSize: size, lineHeight: 1.08, textTransform: upper ? 'uppercase' : 'none', textShadow: edge }}>
          {words.map((x, i) => <span key={i} style={{ color: wordState(x, ms) === 'next' ? '#B9B9B9' : ink }}>{x[0]}</span>)}
        </div>
      </div>
    );
  }
  return (
    <div style={{ ...box, transform: `translateY(${(1 - p) * 26}px) scale(${0.94 + p * 0.06})` }}>
      {name}
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: 22, rowGap: 4, fontFamily: TLIS, fontWeight: 400, fontSize: size, lineHeight: 1.12, textTransform: upper ? 'uppercase' : 'none', letterSpacing: 0, textShadow: dark ? 'none' : '0 6px 28px rgba(0,0,0,.5)' }}>
        {words.map((x, i) => {
          const st = wordState(x, ms);
          return <span key={i} style={{ color: st === 'now' ? color : ink, opacity: st === 'next' ? 0.55 : 1, transform: st === 'now' ? 'translateY(-5px) scale(1.07)' : 'none', display: 'inline-block' }}>{x[0]}</span>;
        })}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- uploaded media

const Missing: React.FC<{ layer: Layer; what: string }> = ({ layer, what }) => (
  <div style={{ ...frameOf(layer), border: '6px dashed rgba(255,255,255,.5)', color: 'rgba(255,255,255,.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: INTER, fontSize: 34, textAlign: 'center' }}>{what}</div>
);

/** the frame a picture or a video fills: `w` × `h` around the middle of the picture at height `y` (Placed moves it sideways) */
function frameOf(layer: Layer): React.CSSProperties {
  const w = n(layer, 'w', WIDTH), h = n(layer, 'h', HEIGHT), fit = t(layer, 'fit', 'contain');
  return { position: 'absolute', left: WIDTH / 2 - w / 2, top: n(layer, 'y', HEIGHT / 2) - h / 2, width: w, height: h, objectFit: fit === 'cover' ? 'cover' : fit === 'fill' ? 'fill' : 'contain', borderRadius: n(layer, 'radius', 0), ...maskCss(layer.p) };
}

/** How loud a video or a sound is `local` ms after it started: its volume (or volume keyframes), its ways in and
 *  out, and the fade under the next item when it goes on under it. */
function volumeAt(layer: Layer & { kf?: Item['kf'] }, local: number, len: number, tail: number) {
  const base = layer.kf?.volume?.length ? keyValue(layer.kf.volume, local) : n(layer, 'volume', 1);
  let v = base;
  const inMs = n(layer, 'inMs', 0), outMs = n(layer, 'outMs', 0);
  if (layer.p.inT && inMs > 0 && local < inMs) v *= easeOut(clamp(local / inMs));
  if (layer.p.outT && outMs > 0 && !tail && local > len - outMs) v *= easeOut(clamp((len - local) / outMs));
  if (tail && local > len) v *= clamp(1 - (local - len) / tail);
  return Math.max(0, v);
}

const Picture: React.FC<LP> = ({ layer, s }) => {
  const src = s.assets[t(layer, 'asset', '')];
  return src ? <Img src={src} style={frameOf(layer)} /> : <Missing layer={layer} what="Vyber obrázok" />;
};

const hexRgb = (hex: string): [number, number, number] => { const v = parseInt((/^#?([0-9a-f]{6})$/i.exec(hex.trim())?.[1]) ?? '00ff00', 16); return [v >> 16, (v >> 8) & 255, v & 255]; };

/** Takes one colour out of a video frame (green screen), into a canvas. */
function keyFrame(canvas: HTMLCanvasElement | null, frame: CanvasImageSource, p: Props) {
  if (!canvas) return;
  const f = frame as { displayWidth?: number; displayHeight?: number; videoWidth?: number; videoHeight?: number; naturalWidth?: number; naturalHeight?: number; width?: number; height?: number };
  const w0 = f.displayWidth ?? f.videoWidth ?? f.naturalWidth ?? (typeof f.width === 'number' ? f.width : 0), h0 = f.displayHeight ?? f.videoHeight ?? f.naturalHeight ?? (typeof f.height === 'number' ? f.height : 0);
  if (!w0 || !h0) return;
  const k = Math.min(1, 960 / w0), w = Math.round(w0 * k), h = Math.round(h0 * k);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) return;
  g.drawImage(frame, 0, 0, w, h);
  let img: ImageData;
  try { img = g.getImageData(0, 0, w, h); } catch { return; } // a file from elsewhere that may not be read: shown as it is
  const [kr, kg, kb] = hexRgb(typeof p.keyColor === 'string' ? p.keyColor : '#00FF00');
  const kcb = -0.168736 * kr - 0.331264 * kg + 0.5 * kb, kcr = 0.5 * kr - 0.418688 * kg - 0.081312 * kb;
  const th = (typeof p.keySim === 'number' ? p.keySim : 0.4) * 120, soft = Math.max(1, (typeof p.keySoft === 'number' ? p.keySoft : 0.1) * 120);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], gg = d[i + 1], bb = d[i + 2];
    const cb = -0.168736 * r - 0.331264 * gg + 0.5 * bb, cr = 0.5 * r - 0.418688 * gg - 0.081312 * bb;
    const a = clamp((Math.hypot(cb - kcb, cr - kcr) - th) / soft);
    if (a < 1) {
      d[i + 3] = Math.round(d[i + 3] * a);
      // what is left of the key colour at the edges is greyed out
      const y = 0.299 * r + 0.587 * gg + 0.114 * bb;
      d[i] = y + (r - y) * a; d[i + 1] = y + (gg - y) * a; d[i + 2] = y + (bb - y) * a;
    }
  }
  g.putImageData(img, 0, 0);
}

const Movie: React.FC<LP> = ({ layer, s, local = 0, len = 1, tail = 0 }) => {
  const src = s.assets[t(layer, 'asset', '')];
  const canvas = useRef<HTMLCanvasElement>(null);
  const keyed = b(layer, 'key', false);
  const pRef = useRef(layer.p);
  pRef.current = layer.p;
  const onFrame = useCallback((f: CanvasImageSource) => keyFrame(canvas.current, f, pRef.current), []);
  if (!src) return <Missing layer={layer} what="Vyber video" />;
  const style = frameOf(layer);
  const shown = keyed ? { ...style, opacity: 0 } : style;
  const over = keyed ? <canvas ref={canvas} style={{ ...style, objectFit: style.objectFit as React.CSSProperties['objectFit'] }} /> : null;
  // a speed curve or backwards: every frame is picked from the source on its own (and the sound is left out)
  if (t(layer, 'curve', '') || b(layer, 'reverse', false)) {
    return <><Freeze frame={Math.max(0, Math.round(sourceSec(layer.p, local, len) * s.fps))}><OffthreadVideo src={src} muted style={shown} onVideoFrame={keyed ? onFrame : undefined} /></Freeze>{over}</>;
  }
  const speed = n(layer, 'speed', 1);
  return (
    <>
      <OffthreadVideo src={src} trimBefore={Math.round(n(layer, 'from', 0) * s.fps)} playbackRate={speed} style={shown}
        volume={(f) => volumeAt(layer, (f / s.fps) * 1000, len, tail)} onVideoFrame={keyed ? onFrame : undefined} />
      {over}
    </>
  );
};

const Sound: React.FC<LP> = ({ layer, s, len = 1, tail = 0 }) => {
  const src = s.assets[t(layer, 'asset', '')];
  return src ? <Audio src={src} trimBefore={Math.round(n(layer, 'from', 0) * s.fps)} playbackRate={n(layer, 'speed', 1)} volume={(f) => volumeAt(layer, (f / s.fps) * 1000, len, tail)} /> : null;
};

const DRAW: Record<ItemType, React.FC<LP>> = { background: Background, visualizer: Visualizer, header: Header, text: TextLayer, progress: Progress, image: Picture, video: Movie, audio: Sound, shape: Shape, effect: EffectOver };

/** One item at this moment: its keyframes worked out, then its way in / out / loop, its colour, and a flash over
 *  everything under it when it comes on through black or white. */
const ItemView: React.FC<{ item: Item; s: SceneProps; tail: number }> = ({ item, s, tail }) => {
  const local = s.ms - item.start, len = item.end - item.start;
  const p = propsAt(item, Math.min(local, len));
  const layer = { ...item, p };
  const Draw = DRAW[item.type];
  if (item.type === 'audio') return <Draw layer={layer} s={s} local={local} len={len} tail={tail} />;
  const box = boxOf(item.type, p);
  const look = lookAt(p, local, len, tail, s.bass, box, WIDTH, HEIGHT, fxOf(item));
  if (item.type === 'effect') return <Draw layer={layer} s={s} look={look} local={local} len={len} />;
  const grade = gradeOf(p);
  const g = isPlainGrade(grade) ? null : gradeCss(grade, `g-${item.id}`);
  const filter = [
    g?.css ?? '', look.gray ? `grayscale(${clamp(look.gray)})` : '', look.blur ? `blur(${look.blur}px)` : '',
    look.rgb ? `drop-shadow(${14 * look.rgb}px 0 0 rgba(255,0,60,.65)) drop-shadow(${-14 * look.rgb}px 0 0 rgba(0,255,255,.6))` : '',
    look.glitch ? `hue-rotate(${look.glitch * 120}deg) drop-shadow(${18 * look.glitch}px 0 0 rgba(255,0,80,.7)) drop-shadow(${-18 * look.glitch}px 0 0 rgba(0,255,255,.7))` : '',
  ].filter(Boolean).join(' ');
  const moved = look.tx || look.ty || look.rot || look.skew || look.scale !== 1;
  // the item's own effects that are drawn over it stay inside its frame
  const inBox = box ? `inset(${box.y - box.h / 2}px ${WIDTH - box.x - box.w / 2}px ${HEIGHT - box.y - box.h / 2}px ${box.x - box.w / 2}px)` : undefined;
  return (
    <>
      <AbsoluteFill style={{
        transformOrigin: box ? `${box.x}px ${box.y}px` : '50% 50%', transform: moved ? `translate(${look.tx}px, ${look.ty}px) rotate(${look.rot}deg) skewX(${look.skew}deg) scale(${look.scale})` : undefined,
        opacity: look.opacity, filter: filter || undefined, clipPath: look.clip ?? undefined,
      }}>
        {g?.matrix && <svg width={0} height={0} style={{ position: 'absolute' }}><filter id={`g-${item.id}`} colorInterpolationFilters="sRGB"><feColorMatrix type="matrix" values={g.matrix} /></filter></svg>}
        <Placed type={item.type} p={p}><Draw layer={layer} s={s} look={look} local={local} len={len} tail={tail} /></Placed>
        {look.over.map((o, k) => <AbsoluteFill key={k} style={{ clipPath: inBox }}><EffectOver layer={{ id: `${item.id}-fx${k}`, start: item.start, p: { style: o.t, amount: o.k } }} s={s} /></AbsoluteFill>)}
      </AbsoluteFill>
      {look.flash && <AbsoluteFill style={{ background: look.flash.color, opacity: look.flash.a }} />}
    </>
  );
};

/** Puts what is inside where the item's settings say: moved sideways from where it is drawn (the middle of the safe
 *  area, or of the picture for media), scaled and turned around its own centre, and faded. A background and a
 *  sound have no place. */
const Placed: React.FC<{ type: ItemType | 'captions'; p: Props; children: React.ReactNode }> = ({ type, p, children }) => {
  if (type === 'background' || type === 'audio' || type === 'effect') return <>{children}</>;
  const media = type === 'image' || type === 'video' || type === 'shape';
  const num = (k: string, d: number) => (typeof p[k] === 'number' ? (p[k] as number) : d);
  const cx = media ? WIDTH / 2 : SAFE_CX;
  const x = num('x', cx), y = num('y', HEIGHT / 2);
  // a visualizer and a text grow by their own size, media by width and height; the rest by 'scale'
  const k = type === 'visualizer' || type === 'text' || media ? 1 : num('scale', 1);
  return (
    <AbsoluteFill style={{ transformOrigin: cx + 'px ' + y + 'px', transform: 'translateX(' + (x - cx) + 'px) rotate(' + num('rot', 0) + 'deg) scale(' + k + ')', opacity: num('opacity', 1) }}>
      {children}
    </AbsoluteFill>
  );
};

const inMsOf = (i: Item) => (typeof i.p.inMs === 'number' ? i.p.inMs : 0);
/** How long `item` goes on under the next item of its track: as long as that one takes to come on, when it starts
 *  right where this one ends (a transition between the two). */
function tailOf(item: Item, next: Item | undefined) {
  if (!next || Math.abs(next.start - item.end) > 1 || item.type === 'effect' || next.type === 'effect') return 0;
  const id = typeof next.p.inT === 'string' ? next.p.inT : '';
  if (!id || ANIMS.find((a) => a.id === id)?.textOnly) return 0;
  return Math.min(inMsOf(next), next.end - next.start);
}

/** Every track bottom to top; on each, every item for its own stretch of time. An effect that changes what is
 *  under it wraps all the tracks below its own. */
export const Layers: React.FC<{ s: SceneProps }> = ({ s }) => {
  let acc: React.ReactNode[] = [];
  for (const track of s.doc.tracks) {
    if (track.hidden) continue;
    if (track.kind === 'captions') { acc.push(<Placed key={track.id} type="captions" p={track.p}><Captions layer={{ id: track.id, start: 0, p: track.p }} s={s} /></Placed>); continue; }
    const items = [...track.items].sort((a, b) => a.start - b.start);
    const wraps: Item[] = [];
    items.forEach((item, k) => {
      if (!DRAW[item.type]) return;
      if (item.type === 'effect' && effectKind(String(item.p.style ?? '')) === 'wrap') { wraps.push(item); return; }
      const tail = tailOf(item, items[k + 1]);
      const from = Math.round((item.start / 1000) * s.fps), len = Math.max(1, Math.round(((item.end - item.start + tail) / 1000) * s.fps));
      // pictures and videos are put on the page 2 s early (hidden), so they are loaded when they come on and the
      // preview does not show black first; the render waits for every frame anyway
      const media = item.type === 'video' || item.type === 'image';
      acc.push(media
        ? <Sequence key={item.id} from={from} durationInFrames={len} premountFor={Math.round(2 * s.fps)}><ItemView item={item} s={s} tail={tail} /></Sequence>
        : <Sequence key={item.id} from={from} durationInFrames={len} layout="none"><ItemView item={item} s={s} tail={tail} /></Sequence>);
    });
    for (const w of wraps) acc = [<Wrap key={w.id} item={w} s={s}>{acc}</Wrap>];
  }
  return <>{acc}</>;
};
