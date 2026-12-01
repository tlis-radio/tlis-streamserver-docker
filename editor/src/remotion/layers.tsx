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
import React from 'react';
import { AbsoluteFill, Audio, Img, OffthreadVideo, Sequence, random } from 'remotion';
import { FPS, HEIGHT, WIDTH, type Caption, type ClipDoc, type ItemType, type Props } from '../doc';
import {
  ANTON, BANDS, INTER, Logo, LogoPaths, ON_DARK, ON_LIGHT, RED, RED_HOT, SAFE, SAFE_CX, SAFE_W,
  captionAt, clamp, fit, isDark, pop, speakerColor, speakerName, wordState, type SceneProps,
} from './parts';

/** an item, or the captions track standing in for one */
type Layer = { id: string; start: number; p: Props };
type LP = { layer: Layer; s: SceneProps };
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

const TextLayer: React.FC<LP> = ({ layer, s }) => {
  const size = n(layer, 'size', 74);
  const inMs = s.ms - layer.start;
  return (
    <div style={{
      position: 'absolute', left: SAFE.left, width: SAFE_W, top: n(layer, 'y', 480), transform: 'translateY(-50%)', textAlign: 'center', whiteSpace: 'pre-wrap',
      fontFamily: t(layer, 'font', 'anton') === 'inter' ? INTER : ANTON, fontWeight: t(layer, 'font', 'anton') === 'inter' ? 800 : 400, fontSize: size, lineHeight: 1.08, letterSpacing: 1,
      color: t(layer, 'color', '#FFFFFF'), textTransform: b(layer, 'upper', true) ? 'uppercase' : 'none', opacity: layer.start > 0 ? clamp(inMs / 200) : 1,
    }}>{t(layer, 'text', '')}</div>
  );
};

// ---------------------------------------------------------------- captions

/** The name of whoever speaks, above the caption, in their colour. Just the name: no pill, no dot, no frame. */
const Name: React.FC<{ doc: ClipDoc; c: Caption; color: string; shadow: boolean }> = ({ doc, c, color, shadow }) => {
  const name = speakerName(doc, c.speaker);
  if (!name) return null;
  return <div style={{ textAlign: 'center', marginBottom: 14, fontFamily: INTER, fontWeight: 800, fontSize: 38, letterSpacing: 4, textTransform: 'uppercase', lineHeight: 1.1, color, textShadow: shadow ? '0 3px 16px rgba(0,0,0,.55)' : 'none' }}>{name}</div>;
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
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: 10, rowGap: 10, fontFamily: INTER, fontWeight: 800, fontSize: size, lineHeight: 1.12, letterSpacing: -1.5, textTransform: upper ? 'uppercase' : 'none' }}>
          {words.map((x, i) => {
            const st = wordState(x, ms);
            return <span key={i} style={{ padding: '2px 12px', borderRadius: 14, color: st === 'now' ? (dark ? '#fff' : '#111') : ink, background: st === 'now' ? color : 'transparent', opacity: st === 'next' ? 0.42 : 1, display: 'inline-block' }}>{x[0]}</span>;
          })}
        </div>
      </div>
    );
  }
  if (style === 'reveal') {
    return (
      <div style={box}>
        {name}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: 24, rowGap: 2, fontFamily: ANTON, fontSize: size, lineHeight: 1.1, textTransform: upper ? 'uppercase' : 'none', letterSpacing: 1 }}>
          {words.map((x, i) => {
            const st = wordState(x, ms);
            return <span key={i} style={{ color: st === 'now' ? color : ink, opacity: st === 'next' ? 0.14 : 1, transform: `translateY(${st === 'next' ? 16 : (1 - clamp((ms - x[1]) / 110)) * 16}px)`, display: 'inline-block' }}>{x[0]}</span>;
          })}
        </div>
      </div>
    );
  }
  return (
    <div style={{ ...box, transform: `translateY(${(1 - p) * 26}px) scale(${0.94 + p * 0.06})` }}>
      {name}
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: 22, rowGap: 4, fontFamily: INTER, fontWeight: 900, fontSize: size, lineHeight: 1.12, textTransform: upper ? 'uppercase' : 'none', letterSpacing: -1, textShadow: dark ? 'none' : '0 6px 28px rgba(0,0,0,.5)' }}>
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
  return { position: 'absolute', left: WIDTH / 2 - w / 2, top: n(layer, 'y', HEIGHT / 2) - h / 2, width: w, height: h, objectFit: fit === 'cover' ? 'cover' : fit === 'fill' ? 'fill' : 'contain', borderRadius: n(layer, 'radius', 0) };
}

const Picture: React.FC<LP> = ({ layer, s }) => {
  const src = s.assets[t(layer, 'asset', '')];
  return src ? <Img src={src} style={frameOf(layer)} /> : <Missing layer={layer} what="Vyber obrázok" />;
};

const Movie: React.FC<LP> = ({ layer, s }) => {
  const src = s.assets[t(layer, 'asset', '')];
  return src ? <OffthreadVideo src={src} startFrom={Math.round(n(layer, 'from', 0) * FPS)} volume={n(layer, 'volume', 1)} style={frameOf(layer)} /> : <Missing layer={layer} what="Vyber video" />;
};

const Sound: React.FC<LP> = ({ layer, s }) => {
  const src = s.assets[t(layer, 'asset', '')];
  return src ? <Audio src={src} startFrom={Math.round(n(layer, 'from', 0) * FPS)} volume={n(layer, 'volume', 1)} /> : null;
};

const DRAW: Record<ItemType, React.FC<LP>> = { background: Background, visualizer: Visualizer, header: Header, text: TextLayer, progress: Progress, image: Picture, video: Movie, audio: Sound };

/** Puts what is inside where the item's settings say: moved sideways from where it is drawn (the middle of the safe
 *  area, or of the picture for media), scaled and turned around its own centre, and faded. A background and a
 *  sound have no place. */
const Placed: React.FC<{ type: ItemType | 'captions'; p: Props; children: React.ReactNode }> = ({ type, p, children }) => {
  if (type === 'background' || type === 'audio') return <>{children}</>;
  const media = type === 'image' || type === 'video';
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

/** Every track bottom to top; on each, every item for its own stretch of time. */
export const Layers: React.FC<{ s: SceneProps }> = ({ s }) => (
  <>
    {s.doc.tracks.map((track) => {
      if (track.hidden) return null;
      if (track.kind === 'captions') return <Placed key={track.id} type="captions" p={track.p}><Captions layer={{ id: track.id, start: 0, p: track.p }} s={s} /></Placed>;
      return track.items.map((item) => {
        const Draw = DRAW[item.type];
        const from = Math.round((item.start / 1000) * FPS), len = Math.max(1, Math.round(((item.end - item.start) / 1000) * FPS));
        return Draw ? <Sequence key={item.id} from={from} durationInFrames={len} layout="none"><Placed type={item.type} p={item.p}><Draw layer={item} s={s} /></Placed></Sequence> : null;
      });
    })}
  </>
);
