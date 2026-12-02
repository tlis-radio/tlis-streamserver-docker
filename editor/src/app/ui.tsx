// The editor's own controls, so nothing on screen is a browser default: dropdown, switch, colour, number,
// confirm dialog, and the scrollbar under the timeline. Same look as the curator's (gray fields, red when active).
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { faCheck, faChevronDown, faExpand, faTableColumns } from '@fortawesome/free-solid-svg-icons';
import { embedded } from './api';
import { SWATCHES } from './fields';

export function Select<T extends string>({ value, options, onChange, disabled, title, up }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean; title?: string;
  /** open upwards (for a control at the bottom of the screen) */
  up?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // the list is drawn over everything (in a portal), so no panel around the control can cut it off; it opens
  // upwards when there is no room below, and closes when something scrolls under it
  const [at, setAt] = useState<React.CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!open || !ref.current) { setAt(null); return; }
    const r = ref.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 8, above = r.top - 8;
    const goUp = up || (below < Math.min(260, options.length * 33 + 10) && above > below);
    const maxHeight = Math.max(120, Math.min(260, goUp ? above : below));
    setAt(goUp ? { left: r.left, minWidth: r.width, bottom: window.innerHeight - r.top + 4, maxHeight } : { left: r.left, minWidth: r.width, top: r.bottom + 4, maxHeight });
  }, [open, up, options.length]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!menu.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('scroll', close, true); window.addEventListener('resize', close);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', off); window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('mousedown', off); window.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className={`select${open ? ' open' : ''}`} ref={ref} title={title}>
      <button type="button" className="select-btn" disabled={disabled} onClick={() => setOpen(!open)}>
        <span>{options.find((o) => o.value === value)?.label ?? value}</span><FontAwesomeIcon icon={faChevronDown} />
      </button>
      {open && at && createPortal(
        <div className="select-menu" ref={menu} style={at}>
          {options.map((o) => (
            <button type="button" key={o.value} className={o.value === value ? 'on' : ''} onClick={() => { onChange(o.value); setOpen(false); }}>
              <span>{o.label}</span>{o.value === value && <FontAwesomeIcon icon={faCheck} />}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}

/** On/off as a switch with its label. */
export function Switch({ on, onChange, children }: { on: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return <button type="button" className={`switch${on ? ' on' : ''}`} onClick={() => onChange(!on)}><i /><span>{children}</span></button>;
}

/** On/off as a button that stays pressed (toolbars). */
export function Chip({ on, onChange, icon, children, title }: { on: boolean; onChange: (v: boolean) => void; icon?: IconDefinition; children?: React.ReactNode; title?: string }) {
  return <button type="button" className={`chip${on ? ' on' : ''}`} title={title} onClick={() => onChange(!on)}>{icon && <FontAwesomeIcon icon={icon} />}{children}</button>;
}

const HEX = /^#[0-9a-f]{6}$/i;
export function Color({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <div className="color">
      <div className="swatches">
        {SWATCHES.map((c) => <button type="button" key={c} className={c.toLowerCase() === value.toLowerCase() ? 'on' : ''} style={{ background: c }} title={c} onClick={() => onChange(c)} />)}
      </div>
      <div className="color-hex"><i style={{ background: HEX.test(text) ? text : value }} />
        <input value={text} spellCheck={false} maxLength={7} onChange={(e) => { const v = e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`; setText(v); if (HEX.test(v)) onChange(v.toUpperCase()); }} onBlur={() => setText(value)} />
      </div>
    </div>
  );
}

/** A number typed or nudged with the arrows / the wheel of the buttons; taken when the field is left or Enter is pressed.
 *  `scale` turns the stored value into what is shown (milliseconds stored, seconds shown: scale 1000). */
export function Num({ value, min, max, step = 1, unit, scale = 1, digits, onChange }: {
  value: number; min: number; max: number; step?: number; unit?: string; scale?: number; digits?: number; onChange: (v: number) => void;
}) {
  const d = digits ?? (step < 1 ? 2 : 0);
  const show = (v: number) => (v / scale).toFixed(d);
  const [text, setText] = useState(show(value));
  useEffect(() => setText(show(value)), [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const take = (raw: number) => {
    if (!Number.isFinite(raw)) return setText(show(value));
    const next = Math.min(Math.max(raw, min), max);
    if (next !== value) onChange(next); else setText(show(value));
  };
  return (
    <div className="num">
      <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onBlur={() => take(Number(text.replace(',', '.')) * scale)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); take(value + (e.key === 'ArrowUp' ? 1 : -1) * step * scale * (e.shiftKey ? 10 : 1)); }
        }} />
      {unit && <span>{unit}</span>}
      <div className="num-step">
        <button type="button" tabIndex={-1} onClick={() => take(value + step * scale)}>+</button>
        <button type="button" tabIndex={-1} onClick={() => take(value - step * scale)}>−</button>
      </div>
    </div>
  );
}

// ---------- help ----------

/** A small "?" that shows its text while the pointer is over it. Explanations live here, never as text between controls. */
export function Help({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [at, setAt] = useState<{ x: number; y: number; up: boolean } | null>(null);
  const show = () => { const r = ref.current?.getBoundingClientRect(); if (r) setAt({ x: Math.min(window.innerWidth - 150, Math.max(150, r.left + r.width / 2)), y: r.bottom > window.innerHeight - 160 ? r.top : r.bottom, up: r.bottom > window.innerHeight - 160 }); };
  return (
    <span className="help" ref={ref} onMouseEnter={show} onMouseLeave={() => setAt(null)} onClick={(e) => e.preventDefault()}>?
      {at && createPortal(<div className={`help-tip${at.up ? ' up' : ''}`} style={{ left: at.x, top: at.y }}>{children}</div>, document.body)}
    </span>
  );
}

/** A section heading, optionally with its "?" and something on the right. */
export function Section({ title, help, children }: { title: string; help?: React.ReactNode; children?: React.ReactNode }) {
  return <div className="section-title">{title}{help && <Help>{help}</Help>}{children && <span className="section-side">{children}</span>}</div>;
}

/** Buttons side by side, one of them on (a small tab bar). */
export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: React.ReactNode; disabled?: boolean }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
      {options.map((o) => <button type="button" key={o.value} disabled={o.disabled} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}

/** A number on a slider with its value next to it (adjustments). Double-click puts it back to `def`. */
export function Slider({ label, value, min, max, step, def = 0, onChange, onStart }: { label: string; value: number; min: number; max: number; step: number; def?: number; onChange: (v: number) => void; onStart?: () => void }) {
  return (
    <label className="slider" onDoubleClick={() => onChange(def)} title="Dvojklik: späť na pôvodnú hodnotu">
      <span className="slider-head"><span>{label}</span><b>{Math.abs(step) < 1 ? value.toFixed(2) : Math.round(value)}</b></span>
      <input type="range" className="range" min={min} max={max} step={step} value={value} onPointerDown={onStart} onChange={(e) => onChange(Number(e.target.value))} style={{ ['--p' as string]: `${((value - min) / (max - min)) * 100}%` }} />
    </label>
  );
}

// ---------- confirm ----------

interface Ask { title: string; text?: string; ok: string; danger?: boolean; input?: string; done: (v: boolean, text?: string) => void }
let show: ((a: Ask | null) => void) | null = null;

/** "Are you sure?" in the editor's own dialog. Resolves true when confirmed. */
export function confirmBox(o: { title: string; text?: string; ok?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    if (!show) return resolve(window.confirm(o.title));
    show({ ...o, ok: o.ok ?? 'Áno', done: resolve });
  });
}

/** A short text (a folder's name) in the editor's own dialog. Resolves null when cancelled. */
export function inputBox(o: { title: string; value?: string; ok?: string }): Promise<string | null> {
  return new Promise((resolve) => {
    if (!show) return resolve(window.prompt(o.title, o.value ?? ''));
    show({ title: o.title, ok: o.ok ?? 'OK', input: o.value ?? '', done: (v, t) => resolve(v ? (t ?? '').trim() || null : null) });
  });
}

export function DialogHost() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [text, setText] = useState('');
  useEffect(() => { show = (a) => { setText(a?.input ?? ''); setAsk(a); }; return () => { show = null; }; }, []);
  useEffect(() => {
    if (!ask) return;
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') { ask.done(false); setAsk(null); } if (e.key === 'Enter') { ask.done(true, text); setAsk(null); } };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, [ask, text]);
  if (!ask) return null;
  const close = (v: boolean) => { ask.done(v, text); setAsk(null); };
  return (
    <div className="dialog-back" onMouseDown={() => close(false)}>
      <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
        <b>{ask.title}</b>
        {ask.text && <p>{ask.text}</p>}
        {ask.input !== undefined && <input className="dialog-input" value={text} onChange={(e) => setText(e.target.value)} autoFocus spellCheck={false} />}
        <div className="dialog-row">
          <button type="button" className="btn" onClick={() => close(false)}>Zrušiť</button>
          <button type="button" className="btn-primary" autoFocus={ask.input === undefined} onClick={() => close(true)}>{ask.ok}</button>
        </div>
      </div>
    </div>
  );
}

// ---------- the timeline's scrollbar ----------

/** A scrollbar for `target` (whose own is hidden): the thumb shows which part of the clip is in view; drag it, or click the rail. */
export function HScroll({ target, dep }: { target: React.RefObject<HTMLDivElement | null>; dep: unknown }) {
  const rail = useRef<HTMLDivElement>(null);
  const [m, setM] = useState({ left: 0, view: 1, total: 1 });
  useLayoutEffect(() => {
    const el = target.current;
    if (!el) return;
    const read = () => setM({ left: el.scrollLeft, view: el.clientWidth, total: Math.max(el.scrollWidth, 1) });
    read();
    el.addEventListener('scroll', read, { passive: true });
    const ro = new ResizeObserver(read);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => { el.removeEventListener('scroll', read); ro.disconnect(); };
  }, [target, dep]);
  const drag = useRef<{ x: number; left: number } | null>(null);
  const fits = m.view >= m.total - 1;
  const down = (e: React.PointerEvent) => {
    const el = target.current, box = rail.current?.getBoundingClientRect();
    if (!el || !box || fits) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    // a click on the rail jumps there (the thumb's middle lands under the pointer), then the drag goes on from it
    if (!(e.target as HTMLElement).classList.contains('hscroll-thumb')) el.scrollLeft = ((e.clientX - box.left) / box.width) * m.total - m.view / 2;
    drag.current = { x: e.clientX, left: el.scrollLeft };
  };
  const move = (e: React.PointerEvent) => {
    const el = target.current, box = rail.current?.getBoundingClientRect();
    if (!drag.current || !el || !box) return;
    el.scrollLeft = drag.current.left + ((e.clientX - drag.current.x) / box.width) * m.total;
  };
  const up = () => { drag.current = null; };
  return (
    <div className={`hscroll${fits ? ' fits' : ''}`} ref={rail} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <div className="hscroll-thumb" style={{ left: `${(m.left / m.total) * 100}%`, width: `${Math.min(1, m.view / m.total) * 100}%` }} />
    </div>
  );
}

// ---------- inside the curator, or on its own ----------

/** The editor is shown two ways: inside the curator (its menu on the left) or alone over the whole window. This goes
 *  from one to the other and stays on the same project. `before` runs first (the editor saves). */
export function ModeSwitch({ project, before }: { project?: number; before?: () => Promise<void> | void }) {
  const q = project ? `?project=${project}` : '';
  const go = async () => {
    try { await before?.(); } catch { /* leaving anyway: the project saves itself a moment after every change */ }
    (window.top ?? window).location.href = embedded ? `/editor${q}` : `/#/editor${q}`;
  };
  return embedded
    ? <button type="button" className="btn" onClick={go} title="Strih cez celé okno, bez menu Kurátora"><FontAwesomeIcon icon={faExpand} />Celé okno</button>
    : <button type="button" className="btn" onClick={go} title="Späť do Kurátora: Strih s menu vľavo"><FontAwesomeIcon icon={faTableColumns} />Kurátor</button>;
}
