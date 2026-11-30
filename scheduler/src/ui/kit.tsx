'use client';
// The component library every screen is built from: page bar, cards, stats, tables, list rows, badges, charts.
// The look lives in globals.css (.card, .table, .row-item …); these components only make sure it is used the same way.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { faArrowDown, faArrowUp, faChevronRight, faMicrophone, faPause, faPlay, faXmark } from '@fortawesome/free-solid-svg-icons';

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ');

export type Tone = 'red' | 'blue' | 'purple' | 'green' | 'yellow' | 'orange' | 'white' | 'gray';
const TEXT: Record<Tone, string> = {
  red: 'text-red-400', blue: 'text-blue-400', purple: 'text-purple-400', green: 'text-green-400',
  yellow: 'text-yellow-400', orange: 'text-orange-400', white: 'text-white', gray: 'text-gray-400',
};
const FILL: Record<Tone, string> = {
  red: 'bg-red-500', blue: 'bg-blue-500', purple: 'bg-purple-500', green: 'bg-green-500',
  yellow: 'bg-yellow-500', orange: 'bg-orange-500', white: 'bg-white', gray: 'bg-gray-500',
};
const BADGE: Record<Tone, string> = {
  red: 'bg-red-900/40 text-red-200', blue: 'bg-blue-900/40 text-blue-200', purple: 'bg-purple-900/40 text-purple-200',
  green: 'bg-green-900/40 text-green-300', yellow: 'bg-yellow-900/40 text-yellow-200', orange: 'bg-orange-900/40 text-orange-200',
  white: 'bg-gray-600 text-white', gray: 'bg-gray-700 text-gray-300',
};

// ---------- page ----------

/** A breadcrumb part; with `go` it is a link back up. */
export type Crumb = { label: React.ReactNode; go?: () => void };

/** Sticky page header: breadcrumbs (or a title) on the left, the page's controls on the right. */
export function PageBar({ title, crumbs, children }: { title?: string; crumbs?: Crumb[]; children?: React.ReactNode }) {
  const parts: Crumb[] = crumbs ?? (title ? [{ label: title }] : []);
  return (
    <div className="page-bar">
      <nav className="flex items-center gap-2 min-w-0 text-sm" aria-label="breadcrumb">
        {parts.map((c, i) => {
          const last = i === parts.length - 1;
          return (
            <Fragment key={i}>
              {i > 0 && <FontAwesomeIcon icon={faChevronRight} className="text-[10px] text-gray-600 flex-shrink-0" />}
              {c.go && !last
                ? <button onClick={c.go} className="text-gray-400 hover:text-white transition truncate">{c.label}</button>
                : <h1 className={`truncate ${last ? 'font-semibold text-white' : 'text-gray-400'}`}>{c.label}</h1>}
            </Fragment>
          );
        })}
      </nav>
      <div className="ml-auto flex items-center gap-2 flex-wrap">{children}</div>
    </div>
  );
}
/** Old name, kept so existing screens read the same. */
export const FilterBar = PageBar;

/** A titled box. `flush` lets a table or list inside run edge to edge. */
export function Card({ title, hint, actions, flush, className, children }: {
  title?: React.ReactNode; hint?: React.ReactNode; actions?: React.ReactNode; flush?: boolean; className?: string; children?: React.ReactNode;
}) {
  return (
    <section className={cx('card', flush && 'card-flush', className)}>
      {(title || actions) && (
        <header className="card-head">
          <div className="min-w-0">
            {title && <h2 className="card-title">{title}</h2>}
            {hint && <div className="card-hint">{hint}</div>}
          </div>
          {actions && <div className="flex items-center gap-2 flex-shrink-0 flex-wrap justify-end">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export const Empty = ({ children = 'Žiadne dáta' }: { children?: React.ReactNode }) => <div className="empty">{children}</div>;
export const ErrorBox = ({ children }: { children?: React.ReactNode }) => (children ? <div className="bg-red-900/50 px-3 py-2 text-sm text-red-200 border-b border-gray-700">{children}</div> : null);

/** Loading line; with `progress` (0..100) a bar. */
export function Loading({ text = 'Načítavam…', progress }: { text?: string; progress?: number }) {
  return (
    <div className="card text-center py-6">
      <div className="text-xs text-gray-400">{text}</div>
      {progress !== undefined && (
        <div className="w-full max-w-sm mx-auto bg-gray-700 h-1.5 rounded-full overflow-hidden mt-2">
          <div className="bg-red-500 h-full transition-all duration-300" style={{ width: `${progress}%` }} />
        </div>
      )}
    </div>
  );
}

// ---------- numbers ----------

/** The headline number of a screen. `delta` is the change against the period before, in percent. */
export function Stat({ label, value, tone = 'white', sub, delta, onClick }: {
  label: React.ReactNode; value: React.ReactNode; tone?: Tone; sub?: React.ReactNode; delta?: number | null; onClick?: () => void;
}) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2 text-xs text-gray-400 mb-1">
        <span className="truncate">{label}</span>
        {delta != null && (
          <span className={cx('flex items-center gap-1 flex-shrink-0 tabular-nums', delta >= 0 ? 'text-green-400' : 'text-red-400')}>
            <FontAwesomeIcon icon={delta >= 0 ? faArrowUp : faArrowDown} className="text-[9px]" />{Math.abs(Math.round(delta))} %
          </span>
        )}
      </div>
      <div className={cx('text-lg font-bold truncate tabular-nums', TEXT[tone])}>{value}</div>
      {sub && <div className="text-[11px] text-gray-500 mt-0.5 truncate">{sub}</div>}
    </>
  );
  return onClick
    ? <button onClick={onClick} className="card text-left hover:bg-gray-700 transition">{body}</button>
    : <div className="card">{body}</div>;
}
/** Old name for Stat (accent = tone). */
export const StatCard = ({ accent, ...p }: Omit<Parameters<typeof Stat>[0], 'tone'> & { accent?: Tone }) => <Stat {...p} tone={accent} />;

/** A row of Stats that always fills the width. */
export const Stats = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <div className={cx('grid gap-3 mb-3 grid-cols-2', className ?? 'md:grid-cols-4')}>{children}</div>
);

/** Small number inside a card. */
export function Tile({ label, value, tone = 'white', sub }: { label: React.ReactNode; value: React.ReactNode; tone?: Tone; sub?: React.ReactNode }) {
  return (
    <div className="tile">
      <div className="text-[11px] text-gray-400 mb-0.5 truncate">{label}</div>
      <div className={cx('text-sm font-semibold truncate tabular-nums', TEXT[tone])}>{value}</div>
      {sub && <div className="text-[11px] text-gray-500 truncate">{sub}</div>}
    </div>
  );
}

export const Badge = ({ tone = 'gray', title, children }: { tone?: Tone; title?: string; children: React.ReactNode }) => (
  <span className={cx('badge', BADGE[tone])} title={title}>{children}</span>
);

export const Meter = ({ pct, tone = 'red', className }: { pct: number; tone?: Tone; className?: string }) => (
  <div className={cx('w-full bg-gray-900/70 h-1 rounded-full overflow-hidden', className)}>
    <div className={cx('h-full rounded-full', FILL[tone])} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
  </div>
);

// ---------- choices ----------

/** Exclusive choice as pills (period, time range). */
export function Pills<T extends string | number>({ value, options, onChange }: { value: T; options: { value: T; label: React.ReactNode }[]; onChange: (v: T) => void }) {
  return <>{options.map((o) => <button key={String(o.value)} className={o.value === value ? 'pill-on' : 'pill'} onClick={() => onChange(o.value)}>{o.label}</button>)}</>;
}

// ---------- table ----------

export interface Column<T> {
  key: string;
  head?: React.ReactNode;
  cell: (row: T, index: number) => React.ReactNode;
  /** right-aligned, tabular digits, never wraps */
  num?: boolean;
  /** this column takes the leftover width (one per table); its content may truncate */
  main?: boolean;
  /** clicking the header sorts; the comparator is for ascending order */
  sort?: (a: T, b: T) => number;
  className?: string;
  title?: string;
  hide?: 'md' | 'lg';
}

const HIDE = { md: 'hidden md:table-cell', lg: 'hidden lg:table-cell' };

/**
 * The one table. Text column takes the slack, number columns hug the right, so nothing floats in the middle of a wide
 * screen. Sorting, "show more" and an expandable detail row are built in.
 */
export function DataTable<T>({ rows, columns, rowKey, onRow, expand, empty, pageSize, defaultSort, rowClass }: {
  rows: T[]; columns: Column<T>[]; rowKey: (row: T, index: number) => string | number;
  onRow?: (row: T) => void; expand?: (row: T) => React.ReactNode; empty?: React.ReactNode; pageSize?: number;
  defaultSort?: { key: string; desc?: boolean }; rowClass?: (row: T) => string | undefined;
}) {
  const [sort, setSort] = useState(defaultSort ?? null);
  const [shown, setShown] = useState(pageSize ?? Infinity);
  const [open, setOpen] = useState<string | number | null>(null);
  useEffect(() => { setShown(pageSize ?? Infinity); }, [pageSize, rows.length]);

  const sorted = useMemo(() => {
    const col = sort && columns.find((c) => c.key === sort.key);
    if (!col?.sort) return rows;
    const out = [...rows].sort(col.sort);
    return sort!.desc ? out.reverse() : out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);

  if (!rows.length) return <Empty>{empty}</Empty>;
  const cls = (c: Column<T>) => cx(c.num && 'num', c.main && 'col-main', c.hide && HIDE[c.hide], c.className);
  return (
    <>
      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} title={c.title} className={cx(cls(c), c.sort && 'sortable')}
                  onClick={c.sort ? () => setSort(sort?.key === c.key ? { key: c.key, desc: !sort.desc } : { key: c.key, desc: !!c.num }) : undefined}>
                  {c.head}
                  {c.sort && sort?.key === c.key && <FontAwesomeIcon icon={sort.desc ? faArrowDown : faArrowUp} className="ml-1 text-[9px] text-red-400" />}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, shown).map((row, i) => {
              const k = rowKey(row, i);
              const click = expand ? () => setOpen(open === k ? null : k) : onRow ? () => onRow(row) : undefined;
              return (
                <Fragment key={k}>
                  <tr className={cx(click && 'clickable', rowClass?.(row))} onClick={click}>
                    {columns.map((c) => <td key={c.key} className={cls(c)}>{c.cell(row, i)}</td>)}
                  </tr>
                  {expand && open === k && <tr><td colSpan={columns.length} className="!bg-gray-900/60">{expand(row)}</td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {shown < sorted.length && (
        <div className="text-center py-2 border-t border-gray-700/50">
          <button className="btn-ghost" onClick={() => setShown(shown + (pageSize ?? 50))}>Zobraziť ďalšie ({sorted.length - shown})</button>
        </div>
      )}
    </>
  );
}

/** Two-line cell: a white title over a gray line, truncating instead of pushing the table wider. */
export const TitleCell = ({ title, sub, lead }: { title: React.ReactNode; sub?: React.ReactNode; lead?: React.ReactNode }) => (
  <div className="flex items-center gap-2.5 min-w-0">
    {lead}
    <div className="min-w-0">
      <div className="text-white truncate">{title}</div>
      {sub && <div className="text-[11px] text-gray-500 truncate">{sub}</div>}
    </div>
  </div>
);

// ---------- list rows ----------

/** One line of a ranking or list: optional rank and picture, title over a gray line, a value on the right. */
export function Row({ rank, lead, title, sub, value, tone = 'white', onClick, active, meter }: {
  rank?: number; lead?: React.ReactNode; title: React.ReactNode; sub?: React.ReactNode; value?: React.ReactNode; tone?: Tone;
  onClick?: () => void; active?: boolean; meter?: number;
}) {
  const body = (
    <>
      {rank !== undefined && <div className="text-xs font-bold text-gray-400 w-5 flex-shrink-0 tabular-nums">#{rank}</div>}
      {lead}
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-white truncate">{title}</div>
        {sub && <div className="text-xs text-gray-400 truncate">{sub}</div>}
        {meter !== undefined && <Meter pct={meter} tone={tone === 'white' ? 'red' : tone} className="mt-1.5" />}
      </div>
      {value !== undefined && <div className={cx('text-sm font-bold flex-shrink-0 tabular-nums', TEXT[tone])}>{value}</div>}
    </>
  );
  return onClick
    ? <button onClick={onClick} className={active ? 'row-item-on' : 'row-item'}>{body}</button>
    : <div className="row-static">{body}</div>;
}
export const Rows = ({ children }: { children: React.ReactNode }) => <div className="space-y-1.5">{children}</div>;

const COVER = { xs: 'w-8 h-8', sm: 'w-10 h-10', md: 'w-14 h-14', lg: 'w-24 h-24' };
/** Picture from the CMS, or a placeholder. `src` is a ready URL. */
export function Cover({ src, alt = '', size = 'sm', round, className }: { src?: string | null; alt?: string; size?: keyof typeof COVER; round?: boolean; className?: string }) {
  const box = cx(className ?? COVER[size], round ? 'rounded-full' : 'rounded', 'flex-shrink-0 bg-gray-700');
  if (!src) return <div className={cx(box, 'flex items-center justify-center text-gray-500 text-xs')}><FontAwesomeIcon icon={faMicrophone} /></div>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} loading="lazy" className={cx(box, 'object-cover')} />;
}

// ---------- modal ----------

/** Centered dialog for a detail that does not deserve its own page. Escape and a click outside close it. */
export function Modal({ title, subtitle, onClose, children, width = 760 }: { title: React.ReactNode; subtitle?: React.ReactNode; onClose: () => void; children: React.ReactNode; width?: number }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3">
      <div className="absolute inset-0 bg-black/60 fade-in" onClick={onClose} />
      <div className="relative w-full bg-gray-800 border border-gray-700 rounded-lg shadow-2xl flex flex-col max-h-[88vh] pop-in" style={{ maxWidth: width }}>
        <header className="flex items-center gap-3 px-4 py-2.5 border-b border-gray-700 flex-shrink-0">
          <div className="flex-1 min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">{title}</h2>
            {subtitle && <div className="text-xs text-gray-400 truncate">{subtitle}</div>}
          </div>
          <button onClick={onClose} title="Zavrieť" className="w-8 h-8 rounded-md text-gray-400 hover:text-white hover:bg-gray-700 flex-shrink-0"><FontAwesomeIcon icon={faXmark} /></button>
        </header>
        <div className="overflow-y-auto p-3">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

// ---------- charts ----------

/** Shared recharts look, so every graph has the same grid, axes and tooltip. */
export const chart = {
  grid: { strokeDasharray: '3 3', stroke: '#374151' },
  axis: { stroke: '#9CA3AF', tick: { fontSize: 11 } },
  tooltip: { contentStyle: { backgroundColor: '#1F2937', border: 'none', borderRadius: 8, fontSize: 12 }, labelStyle: { color: '#fff' } },
  color: { blue: '#3B82F6', red: '#EF4444', amber: '#F59E0B', purple: '#A855F7', gray: '#6B7280', tlis: '#d43c4a' },
} as const;

export const NavIcon = ({ icon }: { icon: IconDefinition }) => <FontAwesomeIcon icon={icon} className="w-4 text-[13px] flex-shrink-0" />;

// ---------- audio ----------

const mmss = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};

/** Our own player for one audio file, same look as the recordings player in Záznamy: round button, time, seek bar. */
export function AudioPlayer({ src, onDuration }: { src: string; onDuration?: (seconds: number) => void }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [len, setLen] = useState(0);
  const toggle = () => { const a = audio.current; if (!a) return; if (a.paused) a.play().catch(() => {}); else a.pause(); };
  return (
    <div className="flex items-center gap-3 p-2.5 bg-gray-900/60 rounded-lg">
      <audio ref={audio} src={src} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (d && isFinite(d)) { setLen(d); onDuration?.(Math.floor(d)); } }} />
      <button type="button" onClick={toggle} title={playing ? 'Pauza' : 'Prehrať'}
        className="w-9 h-9 flex-shrink-0 rounded-full flex items-center justify-center bg-red-600 hover:bg-red-700 text-white text-xs">
        <FontAwesomeIcon icon={playing ? faPause : faPlay} className={playing ? '' : 'ml-0.5'} />
      </button>
      <div className="flex-1 min-w-0">
        <div className="flex justify-between text-xs text-gray-400 mb-1.5 tabular-nums">
          <span className="text-white font-medium">{mmss(pos)}</span><span>{len ? mmss(len) : '—'}</span>
        </div>
        <div className="h-1.5 bg-gray-700 rounded cursor-pointer" onClick={(e) => {
          const a = audio.current, b = e.currentTarget.getBoundingClientRect();
          if (a && len) a.currentTime = ((e.clientX - b.left) / b.width) * len;
        }}>
          <div className="h-1.5 bg-red-500 rounded" style={{ width: `${len ? Math.min(100, (pos / len) * 100) : 0}%` }} />
        </div>
      </div>
    </div>
  );
}
