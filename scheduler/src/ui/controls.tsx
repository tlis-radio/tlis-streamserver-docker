'use client';
// Our own form controls, so no screen falls back to the browser's native widgets:
// Select (dropdown), Checkbox, NumberField, TimeField, DateField, ColorField, Segmented, ChipPicker, Drawer, Popover.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { faBell, faCalendarDay, faCheck, faChevronDown, faChevronLeft, faChevronRight, faClock, faImage, faMagnifyingGlass, faMicrophoneLines, faMinus, faMusic, faPlus, faVideo, faXmark } from '@fortawesome/free-solid-svg-icons';
import { EXPLICIT_HOURS } from '@/lib/explicit';
import type { Track } from './api';

// ---------- popover ----------

/** Floating panel anchored under (or above) an element. Rendered in <body>, so drawers and tables never clip it. */
export function Popover({ anchor, onClose, children, className = '', matchWidth = false, align = 'left' }: {
  anchor: React.RefObject<HTMLElement | null>; onClose: () => void; children: React.ReactNode; className?: string; matchWidth?: boolean; align?: 'left' | 'right';
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [pos, setPos] = useState<React.CSSProperties>({ visibility: 'hidden', top: 0, left: 0 });

  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      const el = ref.current;
      if (!a || !el) return;
      const w = matchWidth ? a.width : Math.max(el.offsetWidth, a.width);
      const below = window.innerHeight - a.bottom - 12, above = a.top - 12;
      const up = below < Math.min(el.scrollHeight, 220) && above > below;
      const left = Math.max(8, Math.min(align === 'right' ? a.right - w : a.left, window.innerWidth - w - 8));
      setPos({
        left, maxHeight: Math.max(140, up ? above : below),
        ...(up ? { bottom: window.innerHeight - a.top + 4 } : { top: a.bottom + 4 }),
        ...(matchWidth ? { width: a.width } : { minWidth: a.width }),
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [anchor, matchWidth, align]);

  useEffect(() => {
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor.current?.contains(t)) close.current();
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close.current(); } };
    document.addEventListener('mousedown', down);
    window.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', down); window.removeEventListener('keydown', key, true); };
  }, [anchor]);

  return createPortal(
    <div ref={ref} style={pos} className={`fixed z-[70] overflow-auto rounded-lg bg-gray-700 border border-gray-600 shadow-2xl ${className}`}>{children}</div>,
    document.body,
  );
}

// ---------- select ----------

export interface Option<T> { value: T; label: React.ReactNode; text?: string; icon?: IconDefinition; hint?: React.ReactNode }

/**
 * Dropdown. With `label` it is a menu: the button always shows the label and picking an option just calls onChange.
 * A search box appears on its own once the list is long.
 */
export function Select<T extends string | number>({ value, options, onChange, placeholder = 'Vybrať…', label, icon, disabled, className = '', small, align }: {
  value?: T | null; options: Option<T>[]; onChange: (v: T) => void; placeholder?: string; label?: React.ReactNode; icon?: IconDefinition;
  disabled?: boolean; className?: string; small?: boolean; align?: 'left' | 'right';
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const cur = options.find((o) => o.value === value);
  const textOf = (o: Option<T>) => (o.text ?? (typeof o.label === 'string' ? o.label : String(o.value))).toLowerCase();
  const list = q ? options.filter((o) => textOf(o).includes(q.toLowerCase())) : options;
  const searchable = options.length > 8;
  const pick = (o: Option<T>) => { onChange(o.value); setOpen(false); btn.current?.focus(); };
  const toggle = () => { setQ(''); setActive(Math.max(0, options.findIndex((o) => o.value === value))); setOpen(!open); };
  const onKey = (e: React.KeyboardEvent) => {
    if (!open) { if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(list.length - 1, a + 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    if (e.key === 'Enter' && list[active]) { e.preventDefault(); pick(list[active]); }
  };

  return (
    <>
      <button ref={btn} type="button" disabled={disabled} onClick={toggle} onKeyDown={onKey}
        className={`field flex items-center gap-2 text-left ${small ? 'py-1.5 px-2.5 text-xs' : ''} ${open ? 'field-open' : ''} ${className}`}>
        {(icon ?? (!label && cur?.icon)) && <FontAwesomeIcon icon={(icon ?? cur!.icon)!} className="text-gray-400 text-[11px] flex-shrink-0" />}
        <span className={`flex-1 min-w-0 truncate ${label || cur ? '' : 'text-gray-400'}`}>{label ?? cur?.label ?? placeholder}</span>
        <FontAwesomeIcon icon={faChevronDown} className={`text-[9px] text-gray-400 flex-shrink-0 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <Popover anchor={btn} onClose={() => setOpen(false)} align={align} className="p-1 max-w-[90vw]">
          {searchable && (
            <div className="sticky top-0 -mt-1 -mx-1 mb-1 p-1.5 bg-gray-700 border-b border-gray-600">
              <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }} onKeyDown={onKey} placeholder="Hľadať…"
                className="w-full bg-gray-800 rounded px-2 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none" />
            </div>
          )}
          {list.map((o, i) => (
            <button key={String(o.value)} type="button" onClick={() => pick(o)} onMouseEnter={() => setActive(i)}
              className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-left whitespace-nowrap ${small ? 'text-xs' : 'text-sm'} ${i === active ? 'bg-gray-600 text-white' : 'text-gray-200'}`}>
              {o.icon && <FontAwesomeIcon icon={o.icon} className="w-3.5 text-[11px] text-gray-400" />}
              <span className="flex-1 min-w-0 truncate">{o.label}</span>
              {o.hint && <span className="text-[11px] text-gray-400">{o.hint}</span>}
              {!label && o.value === value && <FontAwesomeIcon icon={faCheck} className="text-[10px] text-red-400" />}
            </button>
          ))}
          {!list.length && <div className="px-2.5 py-2 text-xs text-gray-400">Nič sa nenašlo.</div>}
        </Popover>
      )}
    </>
  );
}

// ---------- small controls ----------

export function Checkbox({ checked, onChange, disabled, partial, label, className = '' }: {
  checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; partial?: boolean; label?: React.ReactNode; className?: string;
}) {
  const on = checked || partial;
  return (
    <button type="button" role="checkbox" aria-checked={partial ? 'mixed' : checked} disabled={disabled}
      onClick={(e) => { e.stopPropagation(); onChange(!checked); }}
      className={`group inline-flex items-center gap-2 text-xs text-gray-300 disabled:opacity-40 ${disabled ? '' : 'cursor-pointer'} ${className}`}>
      <span className={`w-4 h-4 rounded flex items-center justify-center border transition flex-shrink-0 ${on ? 'bg-red-600 border-red-600' : 'bg-gray-900/60 border-gray-500 group-hover:border-gray-300'}`}>
        {on && <FontAwesomeIcon icon={partial && !checked ? faMinus : faCheck} className="text-white text-[9px]" />}
      </span>
      {label}
    </button>
  );
}

/** Labelled control. A <div>, not a <label>: our controls are buttons and a label would forward clicks to them. */
export function Field({ label, children, className = '' }: { label: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <div className={`flex flex-col gap-1 min-w-0 ${className}`}><span className="text-xs text-gray-400 whitespace-nowrap">{label}</span>{children}</div>;
}

export function NumberField({ value, onChange, min = 0, max = 9999, step = 1, disabled, suffix, className = '' }: {
  value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; disabled?: boolean; suffix?: string; className?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const clamp = (n: number) => Math.max(min, Math.min(max, Math.round(n)));
  const commit = () => { const n = Number(text.replace(',', '.')); if (Number.isFinite(n) && text.trim() !== '') onChange(clamp(n)); else setText(String(value)); };
  const side = 'w-8 self-stretch flex items-center justify-center text-[10px] text-gray-400 hover:text-white hover:bg-gray-600 transition disabled:opacity-30 disabled:hover:bg-transparent';
  return (
    <div className={`field p-0 flex items-center overflow-hidden ${disabled ? 'opacity-60' : ''} ${className}`}>
      <button type="button" tabIndex={-1} className={side} disabled={disabled || value <= min} onClick={() => onChange(clamp(value - step))}><FontAwesomeIcon icon={faMinus} /></button>
      <input inputMode="numeric" disabled={disabled} value={text} onChange={(e) => setText(e.target.value.replace(/[^\d-]/g, ''))} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'ArrowUp') { e.preventDefault(); onChange(clamp(value + step)); } if (e.key === 'ArrowDown') { e.preventDefault(); onChange(clamp(value - step)); } }}
        className="flex-1 min-w-0 w-10 bg-transparent text-center text-sm text-white py-2 focus:outline-none tabular-nums" />
      {suffix && <span className="text-xs text-gray-400 pr-1">{suffix}</span>}
      <button type="button" tabIndex={-1} className={side} disabled={disabled || value >= max} onClick={() => onChange(clamp(value + step))}><FontAwesomeIcon icon={faPlus} /></button>
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "8", "830", "8:3", "20.15" → "08:00", "08:30", "08:03", "20:15"; null if it isn't a time. */
function parseTime(s: string): string | null {
  const d = s.trim().match(/^(\d{1,2})(?:[:. ]?(\d{1,2}))?$/);
  if (!d) return null;
  const h = Number(d[1]), m = Number(d[2] ?? 0);
  return h < 24 && m < 60 ? `${pad(h)}:${pad(m)}` : null;
}

/** 24-hour time, typed or picked from a quarter-hour list. Value is "HH:MM". */
export function TimeField({ value, onChange, disabled, className = '' }: { value: string; onChange: (v: string) => void; disabled?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const times = useMemo(() => Array.from({ length: 96 }, (_, i) => `${pad(Math.floor(i / 4))}:${pad((i % 4) * 15)}`), []);
  const commit = () => { const t = parseTime(text); if (t) onChange(t); else setText(value); };
  useEffect(() => {
    if (!open) return;
    const near = times.findIndex((t) => t >= value);
    (list.current?.children[Math.max(0, near)] as HTMLElement | undefined)?.scrollIntoView({ block: 'center' });
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div ref={box} className={`field flex items-center gap-2 ${open ? 'field-open' : ''} ${disabled ? 'opacity-60' : ''} ${className}`}>
        <FontAwesomeIcon icon={faClock} className="text-[11px] text-gray-400" />
        <input disabled={disabled} value={text} placeholder="00:00" inputMode="numeric" onFocus={() => setOpen(true)}
          onChange={(e) => setText(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') { commit(); setOpen(false); } }}
          className="w-12 flex-1 min-w-0 bg-transparent text-sm text-white focus:outline-none tabular-nums" />
      </div>
      {open && (
        <Popover anchor={box} onClose={() => setOpen(false)} className="p-1">
          <div ref={list}>
            {times.map((t) => (
              <button key={t} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(t); setOpen(false); }}
                className={`w-full px-3 py-1 rounded-md text-left text-sm tabular-nums ${t === value ? 'bg-red-600 text-white' : t.endsWith(':00') ? 'text-gray-100 hover:bg-gray-600' : 'text-gray-400 hover:bg-gray-600'}`}>{t}</button>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}

const MONTHS = ['január', 'február', 'marec', 'apríl', 'máj', 'jún', 'júl', 'august', 'september', 'október', 'november', 'december'];
const WD = ['Po', 'Ut', 'St', 'Št', 'Pi', 'So', 'Ne'];
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromYmd = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

/** Date as "YYYY-MM-DD" ('' = none), picked from a small month calendar. */
export function DateField({ value, onChange, placeholder = 'Vybrať dátum', clearable, disabled, className = '' }: {
  value: string; onChange: (v: string) => void; placeholder?: string; clearable?: boolean; disabled?: boolean; className?: string;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => (value ? fromYmd(value) : new Date()));
  const first = new Date(view.getFullYear(), view.getMonth(), 1);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const cells = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  const today = ymd(new Date());
  const nav = 'w-7 h-7 rounded-md text-[10px] text-gray-300 hover:bg-gray-600';
  return (
    <>
      <button ref={btn} type="button" disabled={disabled} onClick={() => { setView(value ? fromYmd(value) : new Date()); setOpen(!open); }}
        className={`field flex items-center gap-2 text-left ${open ? 'field-open' : ''} ${className}`}>
        <FontAwesomeIcon icon={faCalendarDay} className="text-[11px] text-gray-400" />
        <span className={`flex-1 whitespace-nowrap ${value ? '' : 'text-gray-400'}`}>{value ? fromYmd(value).toLocaleDateString('sk-SK', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' }) : placeholder}</span>
        {clearable && value && <span role="button" className="text-gray-400 hover:text-white text-[11px]" onClick={(e) => { e.stopPropagation(); onChange(''); }}><FontAwesomeIcon icon={faXmark} /></span>}
      </button>
      {open && (
        <Popover anchor={btn} onClose={() => setOpen(false)} className="p-2 w-[252px]">
          <div className="flex items-center justify-between mb-1">
            <button type="button" className={nav} onClick={() => setView(new Date(view.getFullYear(), view.getMonth() - 1, 1))}><FontAwesomeIcon icon={faChevronLeft} /></button>
            <span className="text-sm font-medium text-white">{MONTHS[view.getMonth()]} {view.getFullYear()}</span>
            <button type="button" className={nav} onClick={() => setView(new Date(view.getFullYear(), view.getMonth() + 1, 1))}><FontAwesomeIcon icon={faChevronRight} /></button>
          </div>
          <div className="grid grid-cols-7 gap-0.5 text-center">
            {WD.map((d) => <span key={d} className="text-[10px] text-gray-400 py-1">{d}</span>)}
            {cells.map((d) => {
              const k = ymd(d), other = d.getMonth() !== view.getMonth();
              return (
                <button key={k} type="button" onClick={() => { onChange(k); setOpen(false); }}
                  className={`h-8 rounded-md text-xs tabular-nums transition ${k === value ? 'bg-red-600 text-white font-semibold' : `${other ? 'text-gray-500' : 'text-gray-100'} hover:bg-gray-600 ${k === today ? 'ring-1 ring-inset ring-red-500/70' : ''}`}`}>{d.getDate()}</button>
              );
            })}
          </div>
          <button type="button" className="mt-1 w-full py-1.5 rounded-md text-xs text-gray-300 hover:bg-gray-600" onClick={() => { onChange(today); setOpen(false); }}>Dnes</button>
        </Popover>
      )}
    </>
  );
}

export const COLORS = ['#96120f', '#dc2626', '#ea580c', '#d97706', '#ca8a04', '#65a30d', '#059669', '#0d9488', '#0891b2', '#2563eb', '#4f46e5', '#7c3aed', '#c026d3', '#db2777', '#4b5563', '#78716c'];

export function ColorField({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [hex, setHex] = useState(value);
  useEffect(() => setHex(value), [value]);
  return (
    <>
      <button ref={btn} type="button" disabled={disabled} title="Farba" onClick={() => setOpen(!open)}
        className={`w-9 h-9 rounded-lg flex-shrink-0 border-2 transition ${open ? 'border-white' : 'border-transparent hover:border-gray-400'}`} style={{ background: value }} />
      {open && (
        <Popover anchor={btn} onClose={() => setOpen(false)} className="p-2.5 w-[212px]">
          <div className="grid grid-cols-8 gap-1.5">
            {COLORS.map((c) => (
              <button key={c} type="button" onClick={() => { onChange(c); setOpen(false); }} style={{ background: c }}
                className={`w-5 h-5 rounded ${c === value.toLowerCase() ? 'ring-2 ring-white' : 'hover:scale-110'} transition`} />
            ))}
          </div>
          <div className="flex items-center gap-2 mt-2.5">
            <span className="w-5 h-5 rounded flex-shrink-0" style={{ background: /^#[0-9a-f]{6}$/i.test(hex) ? hex : value }} />
            <input value={hex} onChange={(e) => { const v = e.target.value.trim(); setHex(v); if (/^#[0-9a-f]{6}$/i.test(v)) onChange(v.toLowerCase()); }} placeholder="#rrggbb" maxLength={7}
              className="flex-1 min-w-0 bg-gray-800 rounded px-2 py-1 text-xs text-white font-mono focus:outline-none" />
          </div>
        </Popover>
      )}
    </>
  );
}

/** A few exclusive choices as joined buttons. */
export function Segmented<T extends string>({ value, options, onChange, disabled, className = '' }: {
  value: T; options: { value: T; label: React.ReactNode; icon?: IconDefinition }[]; onChange: (v: T) => void; disabled?: boolean; className?: string;
}) {
  return (
    <div className={`inline-flex p-0.5 bg-gray-900/60 rounded-lg ${className}`}>
      {options.map((o) => (
        <button key={o.value} type="button" disabled={disabled} onClick={() => onChange(o.value)}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs rounded-md whitespace-nowrap transition ${o.value === value ? 'bg-gray-600 text-white shadow' : 'text-gray-400 hover:text-white'}`}>
          {o.icon && <FontAwesomeIcon icon={o.icon} className="text-[10px]" />}{o.label}
        </button>
      ))}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder, className = '', autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; autoFocus?: boolean }) {
  return (
    <div className={`field flex items-center gap-2 ${className}`}>
      <FontAwesomeIcon icon={faMagnifyingGlass} className="text-[11px] text-gray-400" />
      <input autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="flex-1 min-w-0 bg-transparent text-white placeholder-gray-400 focus:outline-none" />
      {value && <button type="button" className="text-gray-400 hover:text-white text-[11px]" onClick={() => onChange('')}><FontAwesomeIcon icon={faXmark} /></button>}
    </div>
  );
}

/** The three kinds of library files: music, jingles, speech (podcast, talk show, news). */
export const TRACK_KINDS: { value: Track['kind']; label: string; plural: string; icon: IconDefinition; tint: string }[] = [
  { value: 'song', label: 'Skladba', plural: 'Skladby', icon: faMusic, tint: 'bg-gray-700 text-gray-300' },
  { value: 'jingle', label: 'Jingle', plural: 'Jingle', icon: faBell, tint: 'bg-orange-500/15 text-orange-400' },
  { value: 'recording', label: 'Nahrávka', plural: 'Nahrávky', icon: faMicrophoneLines, tint: 'bg-sky-500/15 text-sky-400' },
];
/** What the library also keeps, for clips (Strih). These never go on air, and a file does not change into one. */
export const MEDIA_KINDS: typeof TRACK_KINDS = [
  { value: 'image', label: 'Obrázok', plural: 'Obrázky', icon: faImage, tint: 'bg-emerald-500/15 text-emerald-400' },
  { value: 'video', label: 'Video', plural: 'Videá', icon: faVideo, tint: 'bg-violet-500/15 text-violet-400' },
];
export const LIBRARY_KINDS = [...TRACK_KINDS, ...MEDIA_KINDS];
export const isMedia = (kind: Track['kind']) => kind === 'image' || kind === 'video';
export const kindInfo = (kind: Track['kind']) => LIBRARY_KINDS.find((k) => k.value === kind) ?? TRACK_KINDS[0];

/** Song, jingle or recording, told apart at a glance. */
export function KindIcon({ kind, className = '' }: { kind: Track['kind']; className?: string }) {
  const k = kindInfo(kind);
  return (
    <span title={k.label} className={`inline-flex items-center justify-center w-6 h-6 rounded-md text-[10px] flex-shrink-0 ${k.tint} ${className}`}>
      <FontAwesomeIcon icon={k.icon} />
    </span>
  );
}

// ---------- chip picker (genres, tags) ----------

/** The E of an explicit track, right after its title. */
export function ExplicitMark({ on }: { on: boolean }) {
  return on ? <span title={`Explicitná: hrá len ${EXPLICIT_HOURS}`} className="inline-flex items-center justify-center w-[15px] h-[15px] rounded-[3px] bg-gray-500 text-gray-900 text-[10px] font-bold leading-none flex-shrink-0">E</span> : null;
}

/** Title of a track: cut when long, but the E always stays visible. */
export function TrackTitle({ track, className = 'text-sm text-white' }: { track: Pick<Track, 'title' | 'explicit'>; className?: string }) {
  return <div className={`flex items-center gap-1.5 min-w-0 ${className}`}><span className="truncate">{track.title}</span><ExplicitMark on={track.explicit} /></div>;
}

export type ChipState = 'on' | 'some' | 'off';

/** Pick any number of names from the known ones, or type a new one and create it. */
export function ChipPicker({ options, stateOf, onToggle, prefix = '', placeholder, clean = (s) => s.trim() }: {
  options: string[]; stateOf: (name: string) => ChipState; onToggle: (name: string) => void; prefix?: string; placeholder: string; clean?: (s: string) => string;
}) {
  const [q, setQ] = useState('');
  const name = clean(q);
  const shown = options.filter((o) => o.toLowerCase().includes(q.trim().toLowerCase()));
  const exact = options.find((o) => o.toLowerCase() === name.toLowerCase());
  const enter = () => { if (!name) return; onToggle(exact ?? name); setQ(''); };
  const order = { on: 0, some: 1, off: 2 };
  return (
    <div>
      <div className="field flex items-center gap-2">
        <FontAwesomeIcon icon={faMagnifyingGlass} className="text-[11px] text-gray-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); enter(); } }} placeholder={placeholder}
          className="flex-1 min-w-0 bg-transparent text-white placeholder-gray-400 focus:outline-none" />
      </div>
      <div className="flex flex-wrap gap-1.5 mt-2.5">
        {name && !exact && (
          <button type="button" onClick={enter} className="chip border-dashed border-red-500 text-red-300 hover:bg-red-500/10"><FontAwesomeIcon icon={faPlus} className="text-[9px]" /> Vytvoriť „{prefix}{name}“</button>
        )}
        {[...shown].sort((a, b) => order[stateOf(a)] - order[stateOf(b)] || a.localeCompare(b)).map((o) => {
          const s = stateOf(o);
          return (
            <button key={o} type="button" onClick={() => onToggle(o)}
              className={`chip ${s === 'on' ? 'bg-red-600 border-red-600 text-white' : s === 'some' ? 'border-red-500 text-red-300' : 'border-gray-600 text-gray-300 hover:border-gray-400 hover:text-white'}`}>
              {s !== 'off' && <FontAwesomeIcon icon={s === 'on' ? faCheck : faMinus} className="text-[9px]" />}{prefix}{o}
            </button>
          );
        })}
        {!shown.length && !name && <span className="text-xs text-gray-500">Zatiaľ žiadne. Napíš názov a stlač Enter.</span>}
      </div>
    </div>
  );
}

// ---------- drawer ----------

const openDrawers: object[] = [];

/** Panel sliding in from the right. Escape and a click on the dimmed page close it (only the top one, when stacked). */
export function Drawer({ title, subtitle, icon, onClose, children, footer, actions, width = 520 }: {
  title: React.ReactNode; subtitle?: React.ReactNode; icon?: React.ReactNode; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; width?: number;
  /** buttons in the header, left of the close button */
  actions?: React.ReactNode;
}) {
  const close = useRef(onClose);
  close.current = onClose;
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    const me = {};
    openDrawers.push(me);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && openDrawers[openDrawers.length - 1] === me) close.current(); };
    window.addEventListener('keydown', key);
    return () => { openDrawers.splice(openDrawers.indexOf(me), 1); window.removeEventListener('keydown', key); };
  }, []);
  if (!mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/60 fade-in" onClick={onClose} />
      <aside className="absolute inset-y-0 right-0 max-w-full bg-gray-800 border-l border-gray-700 shadow-2xl flex flex-col drawer-in" style={{ width }}>
        <header className="flex items-center gap-3 px-5 py-3.5 border-b border-gray-700 flex-shrink-0">
          {icon}
          <div className="flex-1 min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">{title}</h2>
            {subtitle && <div className="text-xs text-gray-400 truncate">{subtitle}</div>}
          </div>
          {actions}
          <button type="button" onClick={onClose} title="Zavrieť" className="w-8 h-8 rounded-md text-gray-400 hover:text-white hover:bg-gray-700 flex-shrink-0"><FontAwesomeIcon icon={faXmark} /></button>
        </header>
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex items-center gap-2 px-5 py-3 border-t border-gray-700 flex-shrink-0">{footer}</footer>}
      </aside>
    </div>,
    document.body,
  );
}
