// The panels that set how items move and look (see ../fx.ts), shared by the left tabs and the right-hand panel:
//   TransitionsTab  ways in, ways out and loops, as moving cards: a click puts one on the selected items
//   EffectsTab      effects (put on the timeline as items of their own) and filters (on the selected items)
//   TextTab         a new text, plain or in a ready-made look
//   AnimPanel, SpeedPanel, ColorPanel   the same, as settings of the selected item (right-hand panel)
// The previews are worked out by the very same lookAt the renderer uses, so a card moves like the video will.
import React, { useEffect, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBan, faPlus } from '@fortawesome/free-solid-svg-icons';
import type { Item, Props } from '../doc';
import { ADJUST, ANIMS, CURVES, EFFECTS, FILTERS, LOOPS, MASKS, animLabel, gradeCss, gradeOf, lookAt } from '../fx';
import { FONTS } from '../remotion/parts';
import { TEXT_STYLES } from './fields';
import { Color, Help, Num, Section, Seg, Select, Slider, Switch } from './ui';

type Apply = (fn: (i: Item) => Item) => void;
const num = (p: Props, k: string, d: number) => (typeof p[k] === 'number' ? (p[k] as number) : d);
const str = (p: Props, k: string) => (typeof p[k] === 'string' ? (p[k] as string) : '');

/** ms that run on while the panel is open (for the moving previews), 30 times a second */
function useClock() {
  const [t, setT] = useState(0);
  useEffect(() => {
    let r = 0, last = 0;
    const t0 = performance.now();
    const tick = (now: number) => { if (now - last > 33) { last = now; setT(now - t0); } r = requestAnimationFrame(tick); };
    r = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(r);
  }, []);
  return t;
}

const TW = 96, TH = 60;
/** A small moving picture of a way in / out / loop. */
function AnimTile({ id, side, t, text }: { id: string; side: 'in' | 'out' | 'loop'; t: number; text?: boolean }) {
  const cycle = 1500, local = side === 'loop' ? t : t % cycle;
  const p: Props = side === 'in' ? { inT: id, inMs: 700 } : side === 'out' ? { outT: id, outMs: 700 } : { loopT: id };
  const box = { x: TW / 2, y: TH / 2, w: text ? 64 : 30, h: text ? 22 : 30 };
  const L = id ? lookAt(p, local, side === 'loop' ? 4000 : cycle, 0, 0.5 + 0.5 * Math.sin(t / 140), box, TW, TH) : null;
  const word = 'Ahoj TLIS', shown = L?.revealBy === 'char' ? word.slice(0, Math.round(word.length * L.reveal)) : L?.revealBy === 'word' ? (L.reveal >= 1 ? word : L.reveal >= 0.5 ? 'Ahoj' : '') : word;
  return (
    <div className="anim-tile">
      <div className="anim-stage" style={L ? { transformOrigin: `${box.x}px ${box.y}px`, transform: `translate(${L.tx}px, ${L.ty}px) rotate(${L.rot}deg) scale(${L.scale})`, opacity: L.opacity, filter: L.blur ? `blur(${L.blur * 0.15}px)` : L.glitch ? `hue-rotate(${L.glitch * 120}deg)` : undefined, clipPath: L.clip ?? undefined } : undefined}>
        {text ? <span className="anim-text">{shown}</span> : <i className="anim-box" />}
      </div>
      {L?.flash && <div className="anim-flash" style={{ background: L.flash.color, opacity: L.flash.a }} />}
      {!id && <FontAwesomeIcon icon={faBan} className="anim-none" />}
    </div>
  );
}

// ---------------------------------------------------------------- ways in, out, loops (left tab)

export function TransitionsTab({ items, onApply }: { items: Item[]; onApply: Apply }) {
  const [side, setSide] = useState<'in' | 'out' | 'loop'>('in');
  const t = useClock();
  const first = items[0];
  const text = items.length > 0 && items.every((i) => i.type === 'text');
  const tk = side === 'in' ? 'inT' : side === 'out' ? 'outT' : 'loopT', mk = side === 'in' ? 'inMs' : 'outMs';
  const cur = first ? str(first.p, tk) : '';
  const list = side === 'loop' ? LOOPS.map((l) => ({ id: l.id, label: l.label })) : ANIMS.filter((a) => text || !a.textOnly).map((a) => ({ id: a.id, label: animLabel(a.id, side) }));
  const pick = (id: string) => onApply((i) => {
    if (side === 'loop') return { ...i, p: { ...i.p, loopT: id } };
    const len = i.end - i.start, other = num(i.p, side === 'in' ? 'outMs' : 'inMs', 0);
    const ms = id ? Math.min(num(i.p, mk, 0) || 500, Math.max(100, len - other)) : 0;
    return { ...i, p: { ...i.p, [tk]: id, [mk]: ms } };
  });
  return (
    <>
      <div className="media-tools chips">
        <Seg value={side} onChange={setSide} options={[{ value: 'in', label: 'Príchod' }, { value: 'out', label: 'Odchod' }, { value: 'loop', label: 'Slučka' }]} />
        <Help>Klik na kartu ju dá vybraným prvkom (Ctrl + klik na časovej osi vyberie viac). Príchod prvku, ktorý začína presne tam, kde končí predošlý na tej istej vrstve, ide cez ten predošlý: to je prechod medzi dvoma klipmi. Dĺžku zmeníš aj ťahaním bodky v rohu bloku.</Help>
      </div>
      <div className="scroll pad">
        {!first ? <div className="dim small">Vyber prvok na časovej osi.</div> : (
          <div className="two tight">
            {side !== 'loop'
              ? <label>Dĺžka<Num value={num(first.p, mk, 0)} scale={1000} digits={2} step={0.05} unit="s" min={0} max={Math.max(0.1, first.end - first.start)} onChange={(v) => onApply((i) => ({ ...i, p: { ...i.p, [mk]: Math.min(v, i.end - i.start), [tk]: i.p[tk] || (v > 0 ? 'fade' : '') } }))} /></label>
              : <label>Rýchlosť<Num value={num(first.p, 'loopSp', 1)} min={0.1} max={5} step={0.1} unit="×" onChange={(v) => onApply((i) => ({ ...i, p: { ...i.p, loopSp: v } }))} /></label>}
            <span className="dim small sel-count">{items.length > 1 ? `${items.length} prvky` : ''}</span>
          </div>
        )}
        <div className="anim-grid">
          {[{ id: '', label: 'Žiadny' }, ...list].map((a) => (
            <button key={a.id || 'none'} className={`anim-card${first && cur === a.id ? ' on' : ''}`} disabled={!first} onClick={() => pick(a.id)}>
              <AnimTile id={a.id} side={side} t={t} text={!!ANIMS.find((x) => x.id === a.id)?.textOnly} />
              <span>{a.label}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- effects and filters (left tab)

const SAMPLE = 'linear-gradient(160deg, #f6c08a 0%, #e5261c 38%, #3a7bd5 70%, #0b1b33 100%)';
function FilterTile({ p, id }: { p: Props; id: string }) {
  const g = gradeCss(gradeOf(p), `ft-${id}`);
  return (
    <div className="filter-tile">
      {g.matrix && <svg width={0} height={0} style={{ position: 'absolute' }}><filter id={`ft-${id}`} colorInterpolationFilters="sRGB"><feColorMatrix type="matrix" values={g.matrix} /></filter></svg>}
      <div style={{ background: SAMPLE, filter: g.css || undefined }}><i /></div>
    </div>
  );
}

export function EffectsTab({ items, onApply, onAddEffect }: { items: Item[]; onApply: Apply; onAddEffect: (style: string) => void }) {
  const [what, setWhat] = useState<'fx' | 'filter'>('fx');
  const t = useClock();
  const visual = items.filter((i) => i.type !== 'audio' && i.type !== 'effect');
  const first = visual[0];
  return (
    <>
      <div className="media-tools chips">
        <Seg value={what} onChange={setWhat} options={[{ value: 'fx', label: 'Efekty' }, { value: 'filter', label: 'Filtre' }]} />
        <Help>{what === 'fx' ? 'Efekt pribudne na časovú os na prehrávaciu hlavu ako vlastný prvok. Mení všetko na vrstvách pod ním, kým trvá.' : 'Filter sa dá vybraným prvkom. Jemné úpravy (jas, kontrast, teplota…) sú vpravo na karte Farba.'}</Help>
      </div>
      <div className="scroll pad">
        {what === 'fx' ? (
          <div className="anim-grid">
            {EFFECTS.map((e) => (
              <button key={e.id} className="anim-card" onClick={() => onAddEffect(e.id)}>
                <div className={`fx-tile fx-${e.id}`} style={{ ['--t' as string]: String((t / 1000) % 1) }}><i /></div>
                <span>{e.label}</span>
              </button>
            ))}
          </div>
        ) : (
          <>
            {!first && <div className="dim small">Vyber prvok na časovej osi.</div>}
            {first && FILTERS.some((f) => f.id === first.p.filter) && <Slider label="Sila filtra" value={num(first.p, 'fAmount', 1)} min={0} max={1} step={0.05} def={1} onChange={(v) => onApply((i) => ({ ...i, p: { ...i.p, fAmount: v } }))} />}
            <div className="anim-grid">
              {[{ id: '', label: 'Žiadny' }, ...FILTERS].map((f) => (
                <button key={f.id || 'none'} className={`anim-card${first && str(first.p, 'filter') === f.id ? ' on' : ''}`} disabled={!first} onClick={() => onApply((i) => (i.type === 'audio' || i.type === 'effect' ? i : { ...i, p: { ...i.p, filter: f.id, fAmount: num(i.p, 'fAmount', 1) } }))}>
                  <FilterTile p={{ filter: f.id }} id={f.id || 'none'} />
                  <span>{f.label}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- text (left tab)

export function TextTab({ onAdd }: { onAdd: (p: Props) => void }) {
  return (
    <div className="scroll pad">
      <button className="btn-primary wide" onClick={() => onAdd({})}><FontAwesomeIcon icon={faPlus} />Pridať text</button>
      <Section title="Štýly" help="Hotový vzhľad textu. Všetko sa dá potom zmeniť vpravo." />
      <div className="text-grid">
        {TEXT_STYLES.map((s) => {
          const f = FONTS[str(s.p, 'font') || 'anton'] ?? FONTS.anton;
          const size = Math.min(26, num(s.p, 'size', 74) / 3.6);
          return (
            <button key={s.id} className="text-card" onClick={() => onAdd(s.p)}>
              <span style={{
                fontFamily: f.family, fontWeight: f.weight, fontSize: size, fontStyle: s.p.italic ? 'italic' : 'normal', textTransform: s.p.upper === false ? 'none' : 'uppercase', color: str(s.p, 'color') || '#fff',
                background: str(s.p, 'bg') || undefined, padding: s.p.bg ? '1px 6px' : undefined, borderRadius: 4, WebkitTextStroke: s.p.strokeW ? `1px ${str(s.p, 'strokeC')}` : undefined,
                textShadow: s.p.shadow ? `0 0 8px ${str(s.p, 'shadowC')}` : undefined, letterSpacing: num(s.p, 'spacing', 0) / 4,
              }}>{s.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the selected item (right-hand panel)

/** set = change one setting ('live' while dragging a slider; mark() opened the undo step) */
type SetP = (k: string, v: string | number | boolean, how?: 'commit' | 'live') => void;

export function AnimPanel({ item, set }: { item: Item; set: SetP }) {
  const len = item.end - item.start;
  const opts = (side: 'in' | 'out') => [{ value: '', label: 'Žiadny' }, ...ANIMS.filter((a) => item.type === 'text' || !a.textOnly).map((a) => ({ value: a.id, label: animLabel(a.id, side) }))];
  const row = (side: 'in' | 'out') => {
    const tk = side === 'in' ? 'inT' : 'outT', mk = side === 'in' ? 'inMs' : 'outMs', other = num(item.p, side === 'in' ? 'outMs' : 'inMs', 0);
    return (
      <>
        <Section title={side === 'in' ? 'Príchod' : 'Odchod'} help={side === 'in' ? 'Ako sa prvok objaví. Ak začína presne tam, kde končí predošlý prvok na vrstve, príde cez neho (prechod).' : 'Ako prvok zmizne.'} />
        <div className="two">
          <Select value={str(item.p, tk)} options={opts(side)} onChange={(v) => { set(tk, v); if (v && !num(item.p, mk, 0)) set(mk, Math.min(500, Math.max(100, len - other))); }} />
          <Num value={num(item.p, mk, 0)} scale={1000} digits={2} step={0.05} unit="s" min={0} max={Math.max(0.1, len - other)} onChange={(v) => { set(mk, v); if (v > 0 && !item.p[tk]) set(tk, 'fade'); }} />
        </div>
      </>
    );
  };
  return (
    <>
      {row('in')}
      {row('out')}
      <Section title="Slučka" help="Pohyb, ktorý beží celý čas, kým je prvok vidno." />
      <div className="two">
        <Select value={str(item.p, 'loopT')} options={[{ value: '', label: 'Žiadna' }, ...LOOPS.map((l) => ({ value: l.id, label: l.label }))]} onChange={(v) => set('loopT', v)} />
        <Num value={num(item.p, 'loopSp', 1)} min={0.1} max={5} step={0.1} unit="×" onChange={(v) => set('loopSp', v)} />
      </div>
    </>
  );
}

function CurveIcon({ pts }: { pts: number[] }) {
  const top = 3;
  return <svg viewBox="0 0 60 26" className="curve-icon"><polyline fill="none" stroke="currentColor" strokeWidth={2} points={pts.map((v, i) => `${(i / (pts.length - 1)) * 58 + 1},${24 - (Math.min(top, v) / top) * 22}`).join(' ')} /></svg>;
}

export function SpeedPanel({ item, set, onSpeed }: { item: Item; set: SetP; onSpeed: (v: number) => void }) {
  const curve = str(item.p, 'curve');
  const [mode, setMode] = useState<'normal' | 'curve'>(curve ? 'curve' : 'normal');
  const speed = num(item.p, 'speed', 1);
  return (
    <>
      <Seg value={mode} onChange={setMode} options={[{ value: 'normal', label: 'Normálna' }, { value: 'curve', label: 'Krivka' }]} />
      {mode === 'normal' ? (
        <>
          <Section title="Rýchlosť" help="Rýchlejšie = kratší prvok, pomalšie = dlhší (kým je na vrstve miesto). Zvuk si drží výšku tónu." />
          <Num value={speed} min={0.1} max={10} step={0.05} unit="×" onChange={onSpeed} />
          <div className="chips-row">{[0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5].map((v) => <button key={v} className={`chip${Math.abs(speed - v) < 1e-3 ? ' on' : ''}`} onClick={() => onSpeed(v)}>{v}×</button>)}</div>
        </>
      ) : (
        <>
          <Section title="Krivka rýchlosti" help="Rýchlosť sa mení počas prvku. Zvuk videa sa pri krivke vypne." />
          <div className="anim-grid">
            {[{ id: '', label: 'Žiadna', pts: [1, 1] }, ...CURVES].map((c) => (
              <button key={c.id || 'none'} className={`anim-card${curve === c.id ? ' on' : ''}`} onClick={() => set('curve', c.id)}>
                <div className="anim-tile"><CurveIcon pts={c.pts} /></div><span>{c.label}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {item.type === 'video' && <Switch on={item.p.reverse === true} onChange={(v) => set('reverse', v)}>Prehrať odzadu</Switch>}
    </>
  );
}

export function ColorPanel({ item, set, onStart }: { item: Item; set: SetP; onStart: () => void }) {
  const media = item.type === 'image' || item.type === 'video';
  return (
    <>
      <Section title="Filter" />
      <div className="two">
        <Select value={str(item.p, 'filter')} options={[{ value: '', label: 'Žiadny' }, ...FILTERS.map((f) => ({ value: f.id, label: f.label }))]} onChange={(v) => set('filter', v)} />
        <Num value={num(item.p, 'fAmount', 1)} min={0} max={1} step={0.05} unit="×" onChange={(v) => set('fAmount', v)} />
      </div>
      <Section title="Úpravy" help="Dvojklik na posuvník ho vráti na nulu." />
      {ADJUST.map((a) => <Slider key={a.key} label={a.label} value={num(item.p, a.key, 0)} min={a.min} max={a.max} step={a.step} onStart={onStart} onChange={(v) => set(a.key, v, 'live')} />)}
      {media && (
        <>
          <Section title="Maska" help="Ukáže len časť obrázka alebo videa. Veľkosť, mäkkosť okraja a otočenie nižšie." />
          <div className="mask-grid">
            {[{ id: '', label: 'Žiadna' }, ...MASKS].map((m) => <button key={m.id || 'none'} className={`chip${str(item.p, 'mask') === m.id ? ' on' : ''}`} onClick={() => set('mask', m.id)}>{m.label}</button>)}
          </div>
          {!!item.p.mask && (
            <>
              <Slider label={item.p.mask === 'linear' ? 'Poloha' : 'Veľkosť'} value={num(item.p, 'maskSize', 0.8)} min={0.05} max={1.5} step={0.01} def={0.8} onStart={onStart} onChange={(v) => set('maskSize', v, 'live')} />
              <Slider label="Mäkký okraj" value={num(item.p, 'feather', 0.1)} min={0} max={1} step={0.01} def={0.1} onStart={onStart} onChange={(v) => set('feather', v, 'live')} />
              {(item.p.mask === 'linear' || item.p.mask === 'band') && <Slider label="Otočenie" value={num(item.p, 'maskRot', 0)} min={-180} max={180} step={1} onStart={onStart} onChange={(v) => set('maskRot', v, 'live')} />}
              {item.p.mask === 'rect' && <Slider label="Zaoblenie" value={num(item.p, 'maskRound', 0)} min={0} max={100} step={1} onStart={onStart} onChange={(v) => set('maskRound', v, 'live')} />}
              <Switch on={item.p.maskInv === true} onChange={(v) => set('maskInv', v)}>Obrátiť</Switch>
            </>
          )}
        </>
      )}
      {item.type === 'video' && (
        <>
          <Section title="Kľúčovanie farby" help="Zelené plátno: vybraná farba z videa zmizne a vidno, čo je pod ním." />
          <Switch on={item.p.key === true} onChange={(v) => set('key', v)}>Odstrániť farbu</Switch>
          {item.p.key === true && (
            <>
              <Color value={str(item.p, 'keyColor') || '#00FF00'} onChange={(v) => set('keyColor', v)} />
              <Slider label="Rozsah" value={num(item.p, 'keySim', 0.4)} min={0} max={1} step={0.01} def={0.4} onStart={onStart} onChange={(v) => set('keySim', v, 'live')} />
              <Slider label="Mäkkosť" value={num(item.p, 'keySoft', 0.1)} min={0} max={1} step={0.01} def={0.1} onStart={onStart} onChange={(v) => set('keySoft', v, 'live')} />
            </>
          )}
        </>
      )}
    </>
  );
}
