// The templates. A template is a Scene: one component that draws the whole frame from the project and the moment in
// time. All of them keep what must be read inside SAFE (what Instagram leaves uncovered), give every speaker their own
// colour with the name above the text, and show the clip's real audio.
//
//   eter   the TLIS one: moving red light, a ring of sound around the logo, big white text, the spoken word in the speaker's colour
//   vlna   black, a wall of red bars, words that appear as they are said
//   citat  paper: dark text, the spoken word marked like with a highlighter
import React from 'react';
import { AbsoluteFill, random } from 'remotion';
import { HEIGHT, WIDTH, type Caption, type ClipDoc, type TemplateId } from '../doc';
import {
  ANTON, BANDS, Footer, Header, Headline, INTER, LogoPaths, ON_DARK, ON_LIGHT, RED, RED_HOT, SAFE, SAFE_CX, SAFE_W,
  captionAt, clamp, fit, pop, speakerColor, speakerName, wordState, type SceneProps,
} from './parts';

export interface TemplateDef { id: TemplateId; name: string; hint: string; Scene: React.FC<SceneProps> }

/** The name of whoever speaks, above the caption, in their colour. Just the name: no pill, no dot, no frame. */
const Name: React.FC<{ doc: ClipDoc; c: Caption; color: string; size?: number; shadow?: boolean }> = ({ doc, c, color, size = 38, shadow = true }) => {
  const name = speakerName(doc, c.speaker);
  if (!name) return null;
  return (
    <div style={{ textAlign: 'center', marginBottom: 14, fontFamily: INTER, fontWeight: 800, fontSize: size, letterSpacing: 4, textTransform: 'uppercase', lineHeight: 1.1, color, textShadow: shadow ? '0 3px 16px rgba(0,0,0,.55)' : 'none' }}>
      {name}
    </div>
  );
};

// ---------------------------------------------------------------- Éter

const VIS = { cx: SAFE_CX, cy: 770, r: 168, max: 150 };

const EterBackground: React.FC<{ t: number; bass: number }> = ({ t, bass }) => {
  // slow lights that drift on their own paths; where two meet, the red burns brighter (screen blend)
  const lights = [
    { c: '#E5261C', s: 1250, x: 0.5 + 0.42 * Math.sin(t * 0.21), y: 0.3 + 0.2 * Math.cos(t * 0.17), o: 0.6 },
    { c: '#FF5A36', s: 980, x: 0.5 + 0.45 * Math.cos(t * 0.16 + 1.3), y: 0.72 + 0.2 * Math.sin(t * 0.23 + 0.6), o: 0.42 },
    { c: '#96120F', s: 1500, x: 0.5 + 0.35 * Math.sin(t * 0.12 + 2.4), y: 0.52 + 0.3 * Math.sin(t * 0.14 + 4), o: 0.75 },
    { c: '#FF2D55', s: 820, x: 0.5 + 0.5 * Math.sin(t * 0.27 + 5), y: 0.12 + 0.12 * Math.cos(t * 0.3), o: 0.28 },
    { c: '#FF8A3D', s: 700, x: 0.5 + 0.5 * Math.cos(t * 0.19 + 3.3), y: 0.92 + 0.1 * Math.sin(t * 0.26), o: 0.22 },
  ];
  return (
    <AbsoluteFill style={{ background: 'linear-gradient(165deg, #2A0504 0%, #5E0B09 42%, #170202 100%)', overflow: 'hidden' }}>
      {lights.map((l, i) => (
        <div key={i} style={{
          position: 'absolute', width: l.s, height: l.s, left: l.x * WIDTH - l.s / 2, top: l.y * HEIGHT - l.s / 2, opacity: l.o * (0.85 + bass * 0.3),
          background: `radial-gradient(circle, ${l.c} 0%, ${l.c}00 66%)`, mixBlendMode: 'screen',
        }} />
      ))}
      {/* rays turning slowly behind the ring */}
      <div style={{
        position: 'absolute', width: 2400, height: 2400, left: VIS.cx - 1200, top: VIS.cy - 1200, opacity: 0.1 + bass * 0.14,
        background: 'repeating-conic-gradient(from 0deg, rgba(255,255,255,.9) 0deg 3deg, rgba(255,255,255,0) 3deg 15deg)',
        transform: `rotate(${t * 5}deg)`, mixBlendMode: 'overlay',
        WebkitMaskImage: 'radial-gradient(circle, #000 8%, rgba(0,0,0,.5) 28%, transparent 60%)', maskImage: 'radial-gradient(circle, #000 8%, rgba(0,0,0,.5) 28%, transparent 60%)',
      }} />
      {/* rings of sound leaving the logo */}
      <svg width={WIDTH} height={HEIGHT} style={{ position: 'absolute', inset: 0 }}>
        {[0, 1, 2, 3].map((i) => {
          const p = (t * 0.22 + i / 4) % 1;
          return <circle key={i} cx={VIS.cx} cy={VIS.cy} r={VIS.r + 40 + p * 900} fill="none" stroke="#fff" strokeWidth={3 - p * 2} opacity={(1 - p) * (0.16 + bass * 0.14)} />;
        })}
      </svg>
      {/* dust in the light */}
      {Array.from({ length: 44 }, (_, i) => {
        const speed = 0.018 + random(`s${i}`) * 0.04;
        const y = 1 - ((t * speed + random(`y${i}`)) % 1);
        const x = random(`x${i}`) + 0.03 * Math.sin(t * (0.3 + random(`w${i}`)) + i);
        const size = 4 + random(`z${i}`) * 9;
        return <div key={i} style={{ position: 'absolute', left: x * WIDTH, top: y * HEIGHT, width: size, height: size, borderRadius: size, background: '#fff', opacity: (0.08 + random(`o${i}`) * 0.26) * Math.sin(Math.PI * y) }} />;
      })}
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse at 50% 42%, rgba(0,0,0,0) 38%, rgba(0,0,0,.62) 100%)' }} />
    </AbsoluteFill>
  );
};

/** The spectrum bent into a ring around the logo: lows at the top, mirrored left and right. */
const Ring: React.FC<{ bands: number[]; bass: number }> = ({ bands, bass }) => {
  const n = 96;
  const k = 1 + bass * 0.07;
  return (
    <svg width={WIDTH} height={HEIGHT} style={{ position: 'absolute', inset: 0, filter: 'drop-shadow(0 0 22px rgba(255,90,54,.75))' }}>
      {Array.from({ length: n }, (_, i) => {
        const half = i < n / 2 ? i : n - 1 - i;
        const v = bands[Math.min(BANDS - 1, Math.round((half / (n / 2 - 1)) * (BANDS - 6)))] ?? 0;
        const a = (i / n) * Math.PI * 2 - Math.PI / 2 + Math.PI / n;
        const r0 = VIS.r * k + 22, r1 = r0 + 10 + v * VIS.max;
        return <line key={i} x1={VIS.cx + Math.cos(a) * r0} y1={VIS.cy + Math.sin(a) * r0} x2={VIS.cx + Math.cos(a) * r1} y2={VIS.cy + Math.sin(a) * r1} stroke="#fff" strokeWidth={8} strokeLinecap="round" opacity={0.55 + v * 0.45} />;
      })}
      <defs>
        <radialGradient id="eter-disc" cx="35%" cy="28%" r="85%"><stop offset="0%" stopColor="#D8241A" /><stop offset="100%" stopColor="#6B0B09" /></radialGradient>
      </defs>
      <circle cx={VIS.cx} cy={VIS.cy} r={VIS.r * k} fill="url(#eter-disc)" stroke="#fff" strokeWidth={7} />
      <svg x={VIS.cx - 125 * k} y={VIS.cy - 128 * k} width={250 * k} height={250 * k} viewBox="150 130 780 800"><LogoPaths /></svg>
    </svg>
  );
};

const Eter: React.FC<SceneProps> = ({ doc, ms, progress, bands, bass }) => {
  const c = captionAt(doc, ms);
  const color = c ? speakerColor(doc, c.speaker, ON_DARK) : ON_DARK[0];
  const p = c ? pop(c, ms) : 0;
  return (
    <AbsoluteFill>
      <EterBackground t={ms / 1000} bass={bass} />
      <Header doc={doc} ink="#fff" dim="rgba(255,255,255,.72)" tile="rgba(0,0,0,.28)" />
      <Headline text={doc.headline} color="#fff" top={SAFE.top + 130} />
      <Ring bands={bands} bass={bass} />
      {c && (
        <div style={{ position: 'absolute', left: SAFE.left, width: SAFE_W, top: 1040, height: 350, display: 'flex', flexDirection: 'column', justifyContent: 'center', opacity: clamp(p * 1.6), transform: `translateY(${(1 - p) * 26}px) scale(${0.94 + p * 0.06})` }}>
          <Name doc={doc} c={c} color={color} />
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: 22, rowGap: 4, fontFamily: INTER, fontWeight: 900, fontSize: fit(c.text, 88), lineHeight: 1.12, textTransform: 'uppercase', letterSpacing: -1, textShadow: '0 6px 28px rgba(0,0,0,.5)' }}>
            {c.words.map((w, i) => {
              const s = wordState(w, ms);
              return <span key={i} style={{ color: s === 'now' ? color : '#fff', opacity: s === 'next' ? 0.55 : 1, transform: s === 'now' ? 'translateY(-5px) scale(1.07)' : 'none', display: 'inline-block' }}>{w[0]}</span>;
            })}
          </div>
        </div>
      )}
      <Footer doc={doc} progress={progress} ink="rgba(255,255,255,.85)" track="rgba(255,255,255,.22)" bar="#fff" />
    </AbsoluteFill>
  );
};

// ---------------------------------------------------------------- Vlna

const Vlna: React.FC<SceneProps> = ({ doc, ms, progress, bands, bass }) => {
  const t = ms / 1000;
  const c = captionAt(doc, ms);
  const color = c ? speakerColor(doc, c.speaker, ON_DARK) : ON_DARK[0];
  const p = c ? pop(c, ms) : 0;
  const n = 34, gap = 9, w = (SAFE_W - 60 - gap * (n - 1)) / n, mid = 760, maxH = 250;
  return (
    <AbsoluteFill style={{ background: '#08080A', overflow: 'hidden' }}>
      {/* a red glow that wanders under the bars, and a grid sliding past */}
      <div style={{ position: 'absolute', width: 1700, height: 1700, left: WIDTH / 2 - 850 + Math.sin(t * 0.3) * 260, top: mid - 850 + Math.cos(t * 0.24) * 160, background: `radial-gradient(circle, ${RED_HOT} 0%, rgba(229,38,28,0) 62%)`, opacity: 0.3 + bass * 0.3 }} />
      <div style={{ position: 'absolute', inset: -120, backgroundImage: 'linear-gradient(rgba(255,255,255,.055) 2px, transparent 2px), linear-gradient(90deg, rgba(255,255,255,.055) 2px, transparent 2px)', backgroundSize: '120px 120px', transform: `translate(${(t * 14) % 120}px, ${(t * 22) % 120}px)` }} />
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse at 50% 42%, rgba(0,0,0,0) 30%, rgba(0,0,0,.8) 100%)' }} />
      <Header doc={doc} ink="#fff" dim="rgba(255,255,255,.6)" />
      <Headline text={doc.headline} color="#fff" top={SAFE.top + 130} />
      {/* bars mirrored from the middle out: the lows in the centre */}
      <div style={{ position: 'absolute', left: SAFE.left + 30, top: mid - maxH, height: maxH * 2, width: SAFE_W - 60, display: 'flex', alignItems: 'center', gap, filter: 'drop-shadow(0 0 26px rgba(229,38,28,.55))' }}>
        {Array.from({ length: n }, (_, i) => {
          const d = Math.abs(i - (n - 1) / 2) / ((n - 1) / 2);
          const v = bands[Math.min(BANDS - 1, Math.round(d * (BANDS - 8)))] ?? 0;
          const h = 14 + v * (maxH * 2 - 14) * (1 - d * 0.35);
          return <div key={i} style={{ width: w, height: h, borderRadius: w, background: `linear-gradient(180deg, #FF6A4D 0%, ${RED_HOT} 45%, ${RED} 100%)` }} />;
        })}
      </div>
      {c && (
        <div style={{ position: 'absolute', left: SAFE.left, width: SAFE_W, top: 1040, height: 350, display: 'flex', flexDirection: 'column', justifyContent: 'center', opacity: clamp(p * 1.6) }}>
          <Name doc={doc} c={c} color={color} />
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: 24, rowGap: 2, fontFamily: ANTON, fontSize: fit(c.text, 112), lineHeight: 1.1, textTransform: 'uppercase', letterSpacing: 1 }}>
            {c.words.map((x, i) => {
              const s = wordState(x, ms);
              const k = clamp((ms - x[1]) / 110);
              return <span key={i} style={{ color: s === 'now' ? color : '#fff', opacity: s === 'next' ? 0.14 : 1, transform: s === 'next' ? 'translateY(16px)' : `translateY(${(1 - k) * 16}px)`, display: 'inline-block' }}>{x[0]}</span>;
            })}
          </div>
        </div>
      )}
      <Footer doc={doc} progress={progress} ink="rgba(255,255,255,.75)" track="rgba(255,255,255,.16)" bar={RED_HOT} />
    </AbsoluteFill>
  );
};

// ---------------------------------------------------------------- Citát

const Citat: React.FC<SceneProps> = ({ doc, ms, progress, bands }) => {
  const t = ms / 1000;
  const c = captionAt(doc, ms);
  const color = c ? speakerColor(doc, c.speaker, ON_LIGHT) : ON_LIGHT[0];
  const p = c ? pop(c, ms) : 0;
  const n = 40;
  return (
    <AbsoluteFill style={{ background: '#F4EEE6', overflow: 'hidden' }}>
      {/* paper with stripes drifting across it and two soft red suns */}
      <div style={{ position: 'absolute', inset: -300, background: 'repeating-linear-gradient(115deg, rgba(150,18,15,.055) 0 70px, rgba(150,18,15,0) 70px 190px)', transform: `translateX(${(t * 26) % 210}px)` }} />
      <div style={{ position: 'absolute', width: 1100, height: 1100, left: -380 + Math.sin(t * 0.2) * 120, top: -260 + Math.cos(t * 0.17) * 90, background: 'radial-gradient(circle, rgba(229,38,28,.3) 0%, rgba(229,38,28,0) 65%)' }} />
      <div style={{ position: 'absolute', width: 1300, height: 1300, left: 380 + Math.cos(t * 0.15) * 140, top: 1050 + Math.sin(t * 0.22) * 110, background: 'radial-gradient(circle, rgba(150,18,15,.24) 0%, rgba(150,18,15,0) 65%)' }} />
      <Header doc={doc} ink="#171717" dim="rgba(23,23,23,.6)" />
      <Headline text={doc.headline} color={RED} top={SAFE.top + 130} />
      <div style={{ position: 'absolute', left: SAFE.left + 10, top: 520, fontFamily: ANTON, fontSize: 420, lineHeight: 1, color: RED, opacity: 0.92 }}>“</div>
      {c && (
        <div style={{ position: 'absolute', left: SAFE.left + 20, width: SAFE_W - 40, top: 760, height: 520, display: 'flex', flexDirection: 'column', justifyContent: 'center', opacity: clamp(p * 1.6), transform: `translateY(${(1 - p) * 20}px)` }}>
          <Name doc={doc} c={c} color={color} shadow={false} />
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: 10, rowGap: 10, fontFamily: INTER, fontWeight: 800, fontSize: fit(c.text, 82), lineHeight: 1.12, letterSpacing: -1.5 }}>
            {c.words.map((x, i) => {
              const s = wordState(x, ms);
              return <span key={i} style={{ padding: '2px 12px', borderRadius: 14, color: s === 'now' ? '#fff' : '#171717', background: s === 'now' ? color : 'transparent', opacity: s === 'next' ? 0.42 : 1, display: 'inline-block' }}>{x[0]}</span>;
            })}
          </div>
        </div>
      )}
      {/* the voice as a line of ink above the footer */}
      <div style={{ position: 'absolute', left: SAFE.left + 40, width: SAFE_W - 80, top: 1300, height: 96, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        {Array.from({ length: n }, (_, i) => {
          const d = Math.abs(i - (n - 1) / 2) / ((n - 1) / 2);
          const v = bands[Math.min(BANDS - 1, Math.round(d * (BANDS - 8)))] ?? 0;
          return <div key={i} style={{ width: 9, height: 8 + v * 88, borderRadius: 5, background: RED, opacity: 0.35 + v * 0.65 }} />;
        })}
      </div>
      <Footer doc={doc} progress={progress} ink="rgba(23,23,23,.75)" track="rgba(23,23,23,.14)" bar={RED} />
    </AbsoluteFill>
  );
};

export const TEMPLATES: TemplateDef[] = [
  { id: 'eter', name: 'Éter', hint: 'Červené svetlo, kruh zvuku okolo loga', Scene: Eter },
  { id: 'vlna', name: 'Vlna', hint: 'Čierna, stena červených pruhov', Scene: Vlna },
  { id: 'citat', name: 'Citát', hint: 'Papier, slovo zvýraznené fixkou', Scene: Citat },
];
export const templateOf = (id: string) => TEMPLATES.find((x) => x.id === id) ?? TEMPLATES[0];
