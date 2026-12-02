// The panels that set how items move and look (see ../fx.ts), shared by the left tabs and the right-hand panel:
//   TransitionsTab  ways in, ways out and loops, as moving cards
//   EffectsTab      effects and filters
//   TextTab         a new text, plain or in a ready-made look
//   FxStack         everything that moves the selected item, one under another like rows of a timeline: each has a
//                   bar showing when it plays (drag it, or its end) and its own settings (right-hand panel)
//   SpeedPanel, ColorPanel   settings of the selected item (right-hand panel)
// Every card is dragged (see drag.ts): onto an item on the timeline, into the stack on the right, or, for an effect
// or a text, onto a layer. A click still puts it on what is selected.
// The previews are worked out by the very same lookAt the renderer uses, so a card moves like the video will.
import React, { useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBan, faChevronDown, faChevronRight, faCopy, faGripVertical, faPlus, faRepeat, faRightFromBracket, faRightToBracket, faRotateLeft, faTrash, faWandMagicSparkles } from '@fortawesome/free-solid-svg-icons';
import { addFx, fxOf, uid, withFx, type Fx, type FxKind, type Item, type Props } from '../doc';
import { ADJUST, ANIMS, CURVES, EASES, EFFECTS, FILTERS, LOOPS, MASKS, animLabel, gradeCss, gradeOf, lookAt } from '../fx';
import { FONTS } from '../remotion/parts';
import { addZone, dragStart } from './drag';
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
  const text = !items.length || items.every((i) => i.type === 'text');
  const have = new Set(items.flatMap((i) => fxOf(i).filter((f) => f.kind === side).map((f) => f.t)));
  const list = side === 'loop' ? LOOPS.map((l) => ({ id: l.id, label: l.label })) : ANIMS.filter((a) => text || !a.textOnly).map((a) => ({ id: a.id, label: animLabel(a.id, side) }));
  return (
    <>
      <div className="media-tools chips">
        <Seg value={side} onChange={setSide} options={[{ value: 'in', label: 'Príchod' }, { value: 'out', label: 'Odchod' }, { value: 'loop', label: 'Slučka' }]} />
        <Help>Potiahni kartu na prvok na časovej osi alebo do zoznamu vpravo; klik ju pridá vybraným prvkom. Prvok ich môže mať naraz koľkokoľvek. Príchod prvku, ktorý začína presne tam, kde končí predošlý na tej istej vrstve, ide cez ten predošlý: to je prechod medzi dvoma klipmi.</Help>
      </div>
      <div className="scroll pad">
        <div className="anim-grid first">
          {list.map((a) => (
            <button type="button" key={a.id} className={`anim-card drag${have.has(a.id) ? ' on' : ''}`} onPointerDown={(e) => dragStart(e, { kind: 'fx', fx: side, t: a.id, label: a.label }, () => onApply((i) => addFx(i, side, a.id)))}>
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
  const setFilter = (id: string) => onApply((i) => (i.type === 'audio' || i.type === 'effect' ? i : { ...i, p: { ...i.p, filter: id, fAmount: num(i.p, 'fAmount', 1) } }));
  return (
    <>
      <div className="media-tools chips">
        <Seg value={what} onChange={setWhat} options={[{ value: 'fx', label: 'Efekty' }, { value: 'filter', label: 'Filtre' }]} />
        <Help>{what === 'fx' ? 'Potiahni efekt na prvok: bude len na ňom (nastavenia vpravo, karta Efekty). Potiahni ho na voľné miesto vrstvy alebo naň klikni: bude vlastným prvkom a zmení všetko na vrstvách pod ním, kým trvá.' : 'Potiahni filter na prvok, alebo klikni: dostanú ho vybrané prvky. Jemné úpravy (jas, kontrast, teplota…) sú vpravo na karte Farba.'}</Help>
      </div>
      <div className="scroll pad">
        {what === 'fx' ? (
          <div className="anim-grid first">
            {EFFECTS.map((e) => (
              <button type="button" key={e.id} className="anim-card drag" onPointerDown={(ev) => dragStart(ev, { kind: 'fx', fx: 'effect', t: e.id, label: e.label }, () => onAddEffect(e.id))}>
                <div className={`fx-tile fx-${e.id}`} style={{ ['--t' as string]: String((t / 1000) % 1) }}><i /></div>
                <span>{e.label}</span>
              </button>
            ))}
          </div>
        ) : (
          <>
            {first && FILTERS.some((f) => f.id === first.p.filter) && <Slider label="Sila filtra" value={num(first.p, 'fAmount', 1)} min={0} max={1} step={0.05} def={1} onChange={(v) => onApply((i) => ({ ...i, p: { ...i.p, fAmount: v } }))} />}
            <div className="anim-grid first">
              {[{ id: '', label: 'Žiadny' }, ...FILTERS].map((f) => (
                <button type="button" key={f.id || 'none'} className={`anim-card drag${first && str(first.p, 'filter') === f.id ? ' on' : ''}`} onPointerDown={(ev) => dragStart(ev, { kind: 'filter', id: f.id, label: f.label }, () => setFilter(f.id))}>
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
      <button className="btn-primary wide" onPointerDown={(e) => dragStart(e, { kind: 'new', type: 'text', p: {}, len: 4000, label: 'Text' }, () => onAdd({}))}><FontAwesomeIcon icon={faPlus} />Pridať text</button>
      <Section title="Štýly" help="Hotový vzhľad textu: klikni, alebo ho potiahni na vrstvu. Všetko sa dá potom zmeniť vpravo." />
      <div className="text-grid">
        {TEXT_STYLES.map((s) => {
          const f = FONTS[str(s.p, 'font') || 'anton'] ?? FONTS.anton;
          const size = Math.min(26, num(s.p, 'size', 74) / 3.6);
          return (
            <button type="button" key={s.id} className="text-card drag" onPointerDown={(e) => dragStart(e, { kind: 'new', type: 'text', p: s.p, len: 4000, label: s.label }, () => onAdd(s.p))}>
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

const KIND_LABEL: Record<FxKind, string> = { in: 'Príchod', out: 'Odchod', loop: 'Slučka', effect: 'Efekt' };
const KIND_ICON = { in: faRightToBracket, out: faRightFromBracket, loop: faRepeat, effect: faWandMagicSparkles };
const KINDS: FxKind[] = ['in', 'out', 'loop', 'effect'];
/** what there is of a kind (text-only ways in and out only for a text) */
const typesOf = (kind: FxKind, text: boolean) => (kind === 'loop' ? LOOPS.map((l) => ({ value: l.id, label: l.label }))
  : kind === 'effect' ? EFFECTS.map((e) => ({ value: e.id, label: e.label }))
    : ANIMS.filter((a) => text || !a.textOnly).map((a) => ({ value: a.id, label: animLabel(a.id, kind) })));
export const fxLabel = (f: Fx) => (f.kind === 'loop' ? LOOPS.find((l) => l.id === f.t)?.label : f.kind === 'effect' ? EFFECTS.find((e) => e.id === f.t)?.label : ANIMS.find((a) => a.id === f.t) ? animLabel(f.t, f.kind) : undefined) ?? f.t;

/** One setting of a thing on the stack: its name, a slider, the number, and back to the usual value. */
function PRow({ label, value, min, max, step, def, unit, scale = 1, nstep, digits, onStart, onChange }: {
  label: string; value: number; min: number; max: number; step: number; def: number; unit?: string; scale?: number; nstep?: number; digits?: number;
  onStart: () => void; onChange: (v: number, how: 'commit' | 'live') => void;
}) {
  const hi = Math.max(max, min + step);
  return (
    <div className="prow">
      <span>{label}</span>
      <input type="range" className="range" min={min} max={hi} step={step} value={Math.min(hi, Math.max(min, value))} onPointerDown={onStart} onChange={(e) => onChange(Number(e.target.value), 'live')} style={{ ['--p' as string]: `${((Math.min(hi, Math.max(min, value)) - min) / (hi - min)) * 100}%` }} />
      <Num value={value} min={min} max={hi} step={nstep ?? step} scale={scale} digits={digits} unit={unit} onChange={(v) => onChange(v, 'commit')} />
      <button type="button" className="prow-reset" title="Pôvodná hodnota" disabled={Math.abs(value - def) < 1e-6} onClick={() => onChange(def, 'commit')}><FontAwesomeIcon icon={faRotateLeft} /></button>
    </div>
  );
}

/** change = change the item ('live' inside an undo step opened by onStart); at = the playhead, ms from the item's start (null when it is not on the item) */
export function FxStack({ item, change, onStart, at }: { item: Item; change: (fn: (i: Item) => Item, how?: 'commit' | 'live') => void; onStart: () => void; at: number | null }) {
  const list = fxOf(item), len = Math.max(1, item.end - item.start);
  const root = useRef<HTMLDivElement>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<FxKind | null>(null);
  const [hot, setHot] = useState(false);
  const now = useRef(change);
  now.current = change;
  useEffect(() => addZone({
    over: (x, y, d) => { const r = root.current?.getBoundingClientRect(); const ok = !!r && d.kind === 'fx' && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; setHot(ok); return ok; },
    drop: (_x, _y, d) => { if (d.kind === 'fx') now.current((i) => addFx(i, d.fx, d.t)); },
    leave: () => setHot(false),
  }), []);
  useEffect(() => {
    if (!menu) return;
    const off = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('.fx-add')) setMenu(null); };
    window.addEventListener('mousedown', off);
    return () => window.removeEventListener('mousedown', off);
  }, [menu]);

  const patch = (id: string, v: Partial<Fx>, how: 'commit' | 'live' = 'commit') => change((i) => withFx(i, fxOf(i).map((f) => (f.id === id ? { ...f, ...v } : f))), how);
  const drop = (id: string) => change((i) => withFx(i, fxOf(i).filter((f) => f.id !== id)));
  const copy = (id: string) => change((i) => withFx(i, fxOf(i).flatMap((f) => (f.id === id ? [f, { ...f, id: uid() }] : [f]))));
  const toggle = (id: string) => setClosed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  /** dragging a bar on its lane: 'len' = its end (how long), 'move' = the whole of it (when it starts) */
  const laneDrag = (f: Fx, mode: 'len' | 'move') => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const w = ((e.currentTarget as HTMLElement).closest('.fx-lane') as HTMLElement).getBoundingClientRect().width || 1;
    const x0 = e.clientX, ms0 = f.ms ?? 0, d0 = f.delay ?? 0, dir = f.kind === 'in' ? 1 : -1;
    let marked = false;
    const move = (ev: PointerEvent) => {
      if (!marked) { marked = true; onStart(); }
      const dx = ((ev.clientX - x0) / w) * len * dir;
      if (mode === 'len') patch(f.id, { ms: Math.round(Math.min(Math.max(50, ms0 + dx), len - d0)) }, 'live');
      else patch(f.id, { delay: Math.round(Math.min(Math.max(0, d0 + dx), Math.max(0, len - ms0))) }, 'live');
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };
  /** dragging a row by its grip: its place in the stack */
  const reorder = (id: string) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    let marked = false;
    const move = (ev: PointerEvent) => {
      const rows = Array.from(root.current?.querySelectorAll<HTMLElement>('[data-fx]') ?? []);
      let to = rows.findIndex((r) => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
      if (to < 0) to = rows.length;
      const from = rows.findIndex((r) => r.dataset.fx === id);
      if (from < 0 || to === from || to === from + 1) return;
      if (!marked) { marked = true; onStart(); }
      change((i) => { const l = fxOf(i), x = l.find((f) => f.id === id); if (!x) return i; const rest = l.filter((f) => f.id !== id); rest.splice(to > from ? to - 1 : to, 0, x); return withFx(i, rest); }, 'live');
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };

  const text = item.type === 'text';
  const sec = (v: number) => `${(v / 1000).toFixed(2)} s`;
  return (
    <div className={`fx-stack${hot ? ' hot' : ''}`} ref={root}>
      <div className="fx-add">
        {KINDS.filter((k) => item.type !== 'audio' || k === 'in' || k === 'out').map((k) => (
          <button type="button" key={k} className={`fx-add-btn ${k}${menu === k ? ' on' : ''}`} onClick={() => setMenu(menu === k ? null : k)}><FontAwesomeIcon icon={faPlus} />{KIND_LABEL[k]}</button>
        ))}
        <Help>Všetko, čo prvkom hýbe. Môže ich byť koľkokoľvek z každého druhu a hrajú naraz. Pridaj tlačidlom, alebo sem potiahni kartu z Prechodov či Efektov. Pruh ukazuje, kedy to hrá: potiahni ho, alebo jeho koniec. Bodka vľavo vypína.</Help>
        {menu && (
          <div className="select-menu fx-menu">
            {typesOf(menu, text).map((o) => <button type="button" key={o.value} onClick={() => { change((i) => addFx(i, menu, o.value)); setMenu(null); }}><span>{o.label}</span></button>)}
          </div>
        )}
      </div>
      <div className="fx-ruler"><span>0</span><span>{sec(len)}</span></div>
      {list.map((f) => {
        const open = !closed.has(f.id), timed = f.kind === 'in' || f.kind === 'out';
        const ms = Math.min(f.ms ?? 0, len), delay = Math.min(f.delay ?? 0, len - ms);
        const left = !timed ? 0 : f.kind === 'in' ? delay / len : (len - delay - ms) / len, width = timed ? ms / len : 1;
        return (
          <div key={f.id} data-fx={f.id} className={`fx-row ${f.kind}${f.off ? ' off' : ''}`}>
            <div className="fx-head">
              <button type="button" className={`fx-dot${f.off ? '' : ' on'}`} title={f.off ? 'Zapnúť' : 'Vypnúť'} onClick={() => patch(f.id, { off: !f.off })} />
              <span className="fx-grip" title="Potiahni: poradie" onPointerDown={reorder(f.id)}><FontAwesomeIcon icon={faGripVertical} /></span>
              <FontAwesomeIcon icon={KIND_ICON[f.kind]} className="fx-icon" />
              <b onClick={() => toggle(f.id)}>{fxLabel(f)}</b>
              <button type="button" title="Duplikovať" onClick={() => copy(f.id)}><FontAwesomeIcon icon={faCopy} /></button>
              <button type="button" title="Odstrániť" onClick={() => drop(f.id)}><FontAwesomeIcon icon={faTrash} /></button>
              <button type="button" title={open ? 'Zbaliť' : 'Rozbaliť'} onClick={() => toggle(f.id)}><FontAwesomeIcon icon={open ? faChevronDown : faChevronRight} /></button>
            </div>
            <div className="fx-lane">
              <div className={`fx-bar${timed ? ' timed' : ''}`} style={{ left: `${left * 100}%`, width: `${Math.max(0.02, width) * 100}%` }} onPointerDown={timed ? laneDrag(f, 'move') : undefined}>
                <span>{timed ? sec(ms) : KIND_LABEL[f.kind]}</span>
                {timed && <i className="fx-edge" onPointerDown={laneDrag(f, 'len')} />}
              </div>
              {at != null && <i className="fx-now" style={{ left: `${(at / len) * 100}%` }} />}
            </div>
            {open && (
              <div className="fx-body">
                <div className="prow sel"><span>Typ</span><Select value={f.t} options={typesOf(f.kind, text)} onChange={(v) => patch(f.id, { t: v })} /></div>
                {timed && (
                  <>
                    <PRow label="Dĺžka" value={f.ms ?? 0} min={50} max={len} step={10} nstep={0.05} scale={1000} digits={2} unit="s" def={Math.min(500, len)} onStart={onStart} onChange={(v, how) => patch(f.id, { ms: Math.round(v), delay: Math.min(f.delay ?? 0, Math.max(0, len - Math.round(v))) }, how)} />
                    <PRow label={f.kind === 'in' ? 'Oneskorenie' : 'Predstih'} value={f.delay ?? 0} min={0} max={Math.max(0, len - (f.ms ?? 0))} step={10} nstep={0.05} scale={1000} digits={2} unit="s" def={0} onStart={onStart} onChange={(v, how) => patch(f.id, { delay: Math.round(v) }, how)} />
                    <div className="prow sel"><span>Krivka</span><Select value={f.ease ?? 'out'} options={EASES.map((x) => ({ value: x.id, label: x.label }))} onChange={(v) => patch(f.id, { ease: v })} /></div>
                    <PRow label="Sila" value={f.amount ?? 1} min={0} max={2} step={0.05} def={1} unit="×" onStart={onStart} onChange={(v, how) => patch(f.id, { amount: v }, how)} />
                  </>
                )}
                {f.kind === 'loop' && (
                  <>
                    <PRow label="Rýchlosť" value={f.sp ?? 1} min={0.1} max={5} step={0.05} def={1} unit="×" onStart={onStart} onChange={(v, how) => patch(f.id, { sp: v }, how)} />
                    <PRow label="Sila" value={f.amount ?? 1} min={0} max={3} step={0.05} def={1} unit="×" onStart={onStart} onChange={(v, how) => patch(f.id, { amount: v }, how)} />
                  </>
                )}
                {f.kind === 'effect' && <PRow label="Sila" value={f.amount ?? 0.6} min={0} max={1} step={0.01} def={0.6} unit="×" onStart={onStart} onChange={(v, how) => patch(f.id, { amount: v }, how)} />}
              </div>
            )}
          </div>
        );
      })}
      <div className="fx-empty">{list.length ? 'Potiahni sem ďalší' : 'Potiahni sem prechod alebo efekt'}</div>
    </div>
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
