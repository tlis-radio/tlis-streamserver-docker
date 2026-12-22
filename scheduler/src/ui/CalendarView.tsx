'use client';
// Week view of one mountpoint. The whole day always fits the window (the hour height is computed from it).
//
// What is drawn:
//   playlist blocks   solid = on air (blocks sharing the air stand side by side, as wide as their share); a block covered by a higher priority = striped lane on the right edge; empty = Default
//   single            one file played start to end (pre-recorded show); always above playlists, at least 18 px tall
//   Live marker       dashed red outline: which episode the studio broadcast is; plays nothing
//   real broadcasts   red bar on the left edge of the day: when the studio was actually connected
//   authorised hours  lighter background where empty, and a green bar in the left gutter (above the cards)
//
// Clicking a block opens it in a drawer. In "Upravovať" mode you draw a new block on empty space (playlist rule or
// Live marker), drag a block to move it, pull a playlist's bottom edge to change its length, and drag a track or a
// CMS episode from the panel on the right onto the calendar to schedule it. Everything snaps to 15 minutes.
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronLeft, faChevronRight, faLayerGroup, faEye, faPen, faPlus, faFileAudio, faTowerBroadcast, faTriangleExclamation, faMusic, faPodcast, faGripVertical } from '@fortawesome/free-solid-svg-icons';
import { api, clock, DAYS, dur, hhmm, outsideWindows, type BroadcastWindow, type LiveSession, type Occurrence, type Rule, type Segment, type Track } from './api';
import { FilterBar } from './kit';
import { useLive } from './live';
import { streamCrumbs, useNav } from './nav';
import { KindIcon, SearchBox, Segmented, TrackTitle, ymd } from './controls';
import { toast } from './dialogs';
import { PlayButton } from './preview';
import RuleDrawer, { formToBody, ruleToForm, type RuleForm } from './RuleDrawer';
import BlockDrawer, { episodeDate, useCmsEpisodes, type BlockInit } from './BlockDrawer';

const DAY = 86_400_000;
const SNAP = 15;
const SLACK = 15 * 60_000;

function monday(t: number) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}
const addDays = (t: number, n: number) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };
const snap = (m: number) => Math.round(m / SNAP) * SNAP;
const isoDay = (t: number) => ((new Date(t).getDay() + 6) % 7) + 1;
const minuteOf = (t: number) => new Date(t).getHours() * 60 + new Date(t).getMinutes();

type Drag =
  | { type: 'new'; idx: number; a: number; b: number }
  | { type: 'move'; rule: Rule; o: Occurrence; grab: number; idx: number; start: number; moved: boolean }
  | { type: 'resize'; rule: Rule; o: Occurrence; idx0: number; length: number; moved: boolean };
interface Ghost { idx: number; start: number; length: number; color: string; label: string }
/** What is being dragged out of the source panel (dataTransfer can't be read during dragover, so it lives here). */
interface Source { trackId?: number; episodeId?: string; title: string; durationSec: number }
let dragSource: Source | null = null;
type Editor = { rule?: Rule; init?: Partial<RuleForm>; at?: number } | { block: 'single' | 'live'; rule?: Rule; init?: BlockInit };

interface CalData { occurrences: Occurrence[]; onAir: { key: string; start: number; end: number; pct: number; off: number }[]; sessions: LiveSession[] }

const NOTHING: Set<string> = new Set();

export default function CalendarView() {
  const nav = useNav();
  const me = nav.me;
  const stream = nav.route.stream!;
  const cur = nav.streams.find((s) => s.name === stream);
  const [week, setWeek] = useState(() => monday(Date.now()));
  const [data, setData] = useState<CalData | null>(null);
  const [segs, setSegs] = useState<Segment[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [windows, setWindows] = useState<BroadcastWindow[]>([]);
  const [now, setNow] = useState(Date.now());
  const [mode, setMode] = useState<'view' | 'edit'>('view');
  const [draw, setDraw] = useState<'playlist' | 'live'>('playlist');
  const [hour, setHour] = useState(32);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hold, setHold] = useState<Ghost | null>(null); // keeps the dropped block in place until the reload lands
  const [dropAt, setDropAt] = useState<Ghost | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [off, setOff] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(`tlis-cal-off:${stream}`) ?? '[]') as string[]); } catch { return new Set(); } });
  const hoursEl = useRef<HTMLDivElement>(null);
  const cols = useRef<(HTMLDivElement | null)[]>([]);

  const load = useCallback(async () => {
    try {
      const [c, s, r] = await Promise.all([
        api<CalData>(`/api/calendar?stream=${stream}&from=${week}&to=${addDays(week, 7)}`), api<Segment[]>('/api/segments'), api<Rule[]>('/api/rules'),
      ]);
      setData(c); setSegs(s); setRules(r);
    } catch (e) { toast((e as Error).message, 'err'); }
  }, [week, stream]);
  useEffect(() => { load(); }, [load]);
  useLive(['calendar', 'segments'], load);
  useEffect(() => { api<BroadcastWindow[]>('/api/windows').then(setWindows).catch(() => {}); }, []);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(id); }, []);

  // one hour = whatever makes 24 of them fill the rest of the window
  useLayoutEffect(() => {
    const fit = () => {
      const top = (hoursEl.current?.getBoundingClientRect().top ?? 180) + window.scrollY;
      setHour(Math.max(18, Math.floor((window.innerHeight - top - 42) / 24)));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  const segById = useMemo(() => new Map(segs.map((s) => [s.id, s])), [segs]);
  const ruleById = useMemo(() => new Map(rules.map((r) => [r.id, r])), [rules]);
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const todayStart = new Date(now).setHours(0, 0, 0, 0);
  const range = `${new Date(week).toLocaleDateString('sk-SK', { day: 'numeric', month: 'numeric' })} – ${new Date(addDays(week, 6)).toLocaleDateString('sk-SK', { day: 'numeric', month: 'numeric', year: 'numeric' })}`;
  const def = segById.get(cur?.defaultSegmentId ?? -1);
  const px = (min: number) => (min / 60) * hour;
  const canEdit = (o: Occurrence) => { const s = segById.get(o.segmentId); return !!cur?.canProgram && !!s && (me.manageAll || s.ownerId === me.id); };
  const editing = mode === 'edit' && !!cur?.canProgram;
  const kindOf = (o: Occurrence) => o.kind ?? 'playlist';
  /** A show (single or Live marker) that is not inside the authorised hours. */
  const unauthorised = (o: Occurrence) => windows.length > 0 && kindOf(o) !== 'playlist' && outsideWindows(windows, isoDay(o.start), minuteOf(o.start), Math.round((o.end - o.start) / 60_000));
  // The legend doubles as a filter: every entry and every segment can be switched off (click) or shown alone
  // (double-click). Only while viewing; editing always shows everything, so nothing gets drawn over unseen.
  const hides = editing ? NOTHING : off;
  const hidden = (o: Occurrence) => hides.has(kindOf(o)) || (kindOf(o) === 'playlist' && hides.has(`seg:${o.segmentId}`));
  const weekSegs = [...new Set((data?.occurrences ?? []).filter((o) => kindOf(o) === 'playlist').map((o) => o.segmentId))]
    .map((id) => segById.get(id)).filter((s): s is Segment => !!s).sort((a, b) => a.name.localeCompare(b.name));
  const filterKeys = ['playlist', 'single', 'live', 'sessions', ...(windows.length ? ['windows'] : []), ...weekSegs.map((s) => `seg:${s.id}`)];
  const setOffSaved = (next: Set<string>) => { setOff(next); try { localStorage.setItem(`tlis-cal-off:${stream}`, JSON.stringify([...next])); } catch { /* private mode */ } };
  const toggleKey = (k: string) => { const n = new Set(off); if (n.has(k)) n.delete(k); else n.add(k); setOffSaved(n); };
  /** Show only this one: among the kinds, or among the segments (which also needs playlists on). */
  const solo = (k: string) => {
    const seg = k.startsWith('seg:');
    setOffSaved(new Set(filterKeys.filter((x) => x !== k && x.startsWith('seg:') === seg && x !== 'windows').concat(seg ? [] : [...off].filter((x) => x.startsWith('seg:')))));
  };
  const chip = (k: string, label: React.ReactNode, mark: React.ReactNode) => (
    <button key={k} type="button" onClick={() => toggleKey(k)} onDoubleClick={() => solo(k)} title="klik = skryť alebo ukázať · dvojklik = len toto"
      className={`flex items-center gap-1.5 px-1.5 py-0.5 rounded flex-shrink-0 transition hover:bg-gray-700 ${off.has(k) ? 'opacity-35 line-through' : 'text-gray-300'}`}>
      {mark}{label}
    </button>
  );
  const lives = hides.has('live') ? [] : data?.occurrences.filter((o) => kindOf(o) === 'live') ?? [];
  const planned = (s: LiveSession) => lives.some((o) => o.start - SLACK < s.end && o.end + SLACK > s.start);
  const open = (o: Occurrence) => {
    const r = ruleById.get(o.ruleId);
    if (!r || !canEdit(o)) return;
    const k = kindOf(o);
    setEditor(k === 'playlist' ? { rule: r, at: o.start } : { block: k, rule: r });
  };

  /** Pieces of a time range that fall on the given day, as top/height in px. */
  const place = (start: number, end: number, day: number) => {
    const next = addDays(day, 1);
    const a = Math.max(start, day), b = Math.min(end, next);
    if (b <= a) return null;
    const scale = (24 * hour) / (next - day); // DST days are 23/25 h long
    return { top: (a - day) * scale, height: Math.max(10, (b - a) * scale) };
  };

  /**
   * Blocks that are covered (wholly or partly) by a higher priority on day d. Each gets a narrow lane on the right
   * edge of the column, drawn above what is on air, so a hidden rule never disappears from the calendar.
   */
  const LANE = 10;
  const coveredOn = (d: number) => {
    if (!data) return [];
    const airByKey = new Map<string, number>();
    for (const a of data.onAir) airByKey.set(a.key, (airByKey.get(a.key) ?? 0) + (a.end - a.start));
    const list = data.occurrences
      .filter((o) => kindOf(o) !== 'live' && (airByKey.get(o.key) ?? 0) < o.end - o.start - 60_000)
      .map((o) => ({ o, p: place(o.start, o.end, d) }))
      .filter((x): x is { o: Occurrence; p: { top: number; height: number } } => !!x.p)
      .sort((a, b) => a.o.start - b.o.start || b.o.priority - a.o.priority);
    const laneEnds: number[] = [];
    return list.map((x) => {
      let lane = laneEnds.findIndex((end) => end <= x.o.start);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = x.o.end;
      return { ...x, lane };
    });
  };
  /** How many covered lanes run alongside [start, end) on day d: the on-air block leaves room for them. */
  const lanesBeside = (cov: ReturnType<typeof coveredOn>, start: number, end: number) =>
    cov.reduce((n, c) => (c.o.start < end && c.o.end > start ? Math.max(n, c.lane + 1) : n), 0);

  /** Which day column and minute of the day the pointer is over. */
  const at = (e: { clientX: number; clientY: number }) => {
    const rects = cols.current.map((c) => c?.getBoundingClientRect());
    let idx = rects.findIndex((r) => r && e.clientX >= r.left && e.clientX < r.right);
    if (idx < 0) idx = rects[0] && e.clientX < rects[0].left ? 0 : 6;
    const r = rects[idx]!;
    return { idx, min: Math.max(0, Math.min(1440, ((e.clientY - r.top) / hour) * 60)) };
  };

  const commit = async (rule: Rule, patch: Partial<RuleForm>, ghost: Ghost) => {
    setHold(ghost);
    try { await api(`/api/rules/${rule.id}`, { method: 'PUT', json: formToBody({ ...ruleToForm(rule), ...patch }, rule.name) }); }
    catch (e) { toast((e as Error).message, 'err'); }
    await load();
    setHold(null);
  };

  const ghostOf = (d: Drag): Ghost | null => {
    if (d.type === 'new') {
      const start = Math.min(d.a, d.b), length = Math.max(SNAP, Math.abs(d.b - d.a));
      return { idx: d.idx, start, length, color: '#ef4444', label: `${hhmm(start)}–${hhmm((start + length) % 1440)}` };
    }
    const seg = segById.get(d.rule.segmentId);
    const color = seg?.color ?? '#4b5563';
    if (d.type === 'move') return d.moved ? { idx: d.idx, start: d.start, length: d.rule.lengthMin, color, label: `${seg?.name ?? ''} · ${hhmm(d.start)}` } : null;
    return d.moved && d.idx0 >= 0 ? { idx: d.idx0, start: d.rule.startMinute, length: d.length, color, label: `${seg?.name ?? ''} · ${d.length} min` } : null;
  };

  // while something is being dragged, follow the pointer anywhere in the window
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const dragging = !!drag;
  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const p = at(e);
      if (d.type === 'new') setDrag({ ...d, b: snap(p.min) });
      else if (d.type === 'move') {
        const start = Math.max(0, Math.min(1440 - SNAP, snap(p.min - d.grab)));
        setDrag({ ...d, idx: p.idx, start, moved: d.moved || p.idx !== d.idx || start !== d.start });
      } else {
        const length = Math.max(SNAP, Math.min(1440, snap((p.idx - d.idx0) * 1440 + p.min - d.rule.startMinute)));
        setDrag({ ...d, length, moved: d.moved || length !== d.length });
      }
    };
    const upEv = () => {
      const d = dragRef.current;
      setDrag(null);
      if (!d) return;
      const g = ghostOf(d);
      if (d.type === 'new') {
        const drawn = d.a !== d.b;
        const start = hhmm(drawn ? Math.min(d.a, d.b) : Math.min(d.a, 1380));
        const lengthMin = drawn ? Math.max(SNAP, Math.abs(d.b - d.a)) : 60;
        const date = ymd(new Date(days[d.idx]));
        setEditor(draw === 'live'
          ? { block: 'live', init: { date, days: [d.idx + 1], start, lengthMin } }
          : { init: { repeat: 'weekly', days: [d.idx + 1], date, start, lengthMin } });
      } else if (!d.moved || !g) {
        if (d.type === 'move') open(d.o);
      } else if (d.type === 'move') {
        const from = isoDay(d.o.start), to = d.idx + 1;
        const dayList = JSON.parse(d.rule.days) as number[];
        commit(d.rule, { start: hhmm(d.start), ...(d.rule.repeat === 'once' ? { date: ymd(new Date(days[d.idx])) } : { days: [...new Set(dayList.map((x) => (x === from ? to : x)))] }) }, g);
      } else commit(d.rule, { lengthMin: d.length }, g);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', upEv);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', upEv); };
  }, [dragging]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A track or CMS episode dropped on a day: it becomes a single starting there. */
  const dropSource = async (idx: number, start: number, src: Source) => {
    const length = Math.ceil(src.durationSec / 60) || 60;
    setDropAt(null);
    setHold({ idx, start, length, color: '#0891b2', label: src.episodeId ? 'Sťahujem z CMS…' : src.title });
    try {
      await api('/api/blocks', { method: 'POST', json: { kind: 'single', stream, trackId: src.trackId, episodeId: src.episodeId, date: ymd(new Date(days[idx])), startMinute: start, punctual: true } });
      const out = windows.length > 0 && outsideWindows(windows, idx + 1, start, length);
      toast(out ? `„${src.title}“ je naplánované mimo povoleného vysielacieho času.` : `„${src.title}“ naplánované na ${DAYS[idx]} ${hhmm(start)}.`, out ? 'err' : 'ok');
    } catch (e) { toast((e as Error).message, 'err'); }
    await load();
    setHold(null);
  };

  const ghost = drag ? ghostOf(drag) : dropAt ?? hold;
  const movingId = drag && drag.type !== 'new' && drag.moved ? drag.rule.id : null;
  const labelEvery = hour < 26 ? 2 : 1;

  return (
    <>
      <FilterBar crumbs={streamCrumbs(nav, 'calendar')}>
        <span className="text-xs text-gray-400 mx-1 whitespace-nowrap tabular-nums">{range}</span>
        <button className="pill" onClick={() => setWeek(addDays(week, -7))} title="Predošlý týždeň"><FontAwesomeIcon icon={faChevronLeft} /></button>
        <button className="pill" onClick={() => setWeek(monday(Date.now()))}>Dnes</button>
        <button className="pill" onClick={() => setWeek(addDays(week, 7))} title="Ďalší týždeň"><FontAwesomeIcon icon={faChevronRight} /></button>
        {cur?.canProgram && <>
          <Segmented className="bg-gray-800" value={mode} onChange={setMode} options={[{ value: 'view', label: 'Prezerať', icon: faEye }, { value: 'edit', label: 'Upravovať', icon: faPen }]} />
          <button className="btn" onClick={() => setEditor({ block: 'live', init: { date: ymd(new Date()), days: [isoDay(Date.now())], start: '20:00', lengthMin: 60 } })}><FontAwesomeIcon icon={faTowerBroadcast} className="text-red-400" /> Naživo</button>
          <button className="btn-primary py-1.5 text-xs" onClick={() => setEditor({})}><FontAwesomeIcon icon={faPlus} /> Pravidlo</button>
        </>}
        <button className="btn" onClick={() => nav.go({ view: 'segments', stream })}><FontAwesomeIcon icon={faLayerGroup} /> Bloky</button>
      </FilterBar>

      <div className="flex items-stretch">
        <div className="card p-0 overflow-hidden flex-1 min-w-0 flex flex-col">
          <div className="order-last px-3 py-1 text-xs text-gray-400 border-t border-gray-700 flex items-center gap-3 min-h-[40px] whitespace-nowrap overflow-hidden">
            {editing ? <>
              <span className="text-gray-400">Kreslím:</span>
              <Segmented value={draw} onChange={setDraw} options={[{ value: 'playlist', label: 'Playlist', icon: faLayerGroup }, { value: 'live', label: 'Naživo', icon: faTowerBroadcast }]} />
              <span className="text-red-300 truncate">ťahaj po prázdnom mieste = nový blok · ťahaj blok = presun · spodný okraj = dĺžka · z panela vpravo = naplánovať súbor</span>
            </> : (
              <div className="flex items-center gap-1 min-w-0 overflow-x-auto">
                {chip('playlist', 'playlist', <span className="w-3 h-3 rounded-sm bg-gray-500" />)}
                {chip('single', 'súbor / relácia zo záznamu', <FontAwesomeIcon icon={faFileAudio} className="text-cyan-300" />)}
                {chip('live', 'naplánované naživo', <span className="w-3 h-3 rounded-sm border border-dashed border-red-400" />)}
                {chip('sessions', 'štúdio naozaj vysielalo', <span className="w-1 h-3 rounded bg-red-500" />)}
                {windows.length > 0 && chip('windows', 'povolený čas', <span className="w-3 h-3 rounded-sm bg-white/15" />)}
                {weekSegs.length > 0 && <span className="w-px h-4 bg-gray-700 mx-1.5 flex-shrink-0" />}
                {weekSegs.map((s) => chip(`seg:${s.id}`, s.name, <span className="w-3 h-3 rounded-sm" style={{ background: s.color }} />))}
                {off.size > 0 && <button type="button" onClick={() => setOffSaved(new Set())} className="ml-1.5 px-1.5 py-0.5 rounded text-red-300 hover:bg-gray-700 flex-shrink-0">ukázať všetko</button>}
                <span className="ml-auto pl-3 text-gray-500 flex-shrink-0">Prázdne miesta hrá {def?.name ?? 'Default'}.</span>
              </div>
            )}
          </div>
          <div className="overflow-x-auto">
            <div className={`grid min-w-[720px] ${drag ? 'select-none' : ''}`} style={{ gridTemplateColumns: '44px repeat(7, 1fr)', ['--hour' as string]: `${hour}px` }}>
              <div className="border-b border-gray-700" />
              {days.map((d, i) => (
                <div key={d} className={`px-2 py-1.5 text-center text-xs border-b border-l border-gray-700 whitespace-nowrap ${d === todayStart ? 'text-white font-semibold' : 'text-gray-400'}`}>
                  {DAYS[i]} <span className={d === todayStart ? 'text-red-400' : ''}>{new Date(d).getDate()}.{new Date(d).getMonth() + 1}.</span>
                </div>
              ))}
              <div ref={hoursEl} className="cal-hours">
                {Array.from({ length: 24 }, (_, h) => <div key={h} className="text-[10px] text-gray-500 text-right pr-1.5 -translate-y-1.5 tabular-nums">{h && h % labelEvery === 0 ? `${h}:00` : ''}</div>)}
              </div>
              {days.map((d, i) => { const cov = coveredOn(d); return (
                <div key={d} ref={(el) => { cols.current[i] = el; }}
                  className={`cal-col border-l border-gray-700 ${d === todayStart ? 'bg-red-500/5' : ''} ${editing ? 'cursor-crosshair touch-none' : ''}`}
                  onPointerDown={(e) => { if (!editing || e.button !== 0 || e.target !== e.currentTarget) return; e.preventDefault(); const m = snap(at(e).min); setDrag({ type: 'new', idx: i, a: m, b: m }); }}
                  onDragOver={(e) => {
                    if (!editing || !dragSource) return;
                    e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
                    const start = Math.min(1440 - SNAP, snap(at(e).min));
                    if (dropAt?.idx !== i || dropAt.start !== start) setDropAt({ idx: i, start, length: Math.ceil(dragSource.durationSec / 60) || 60, color: '#0891b2', label: `${dragSource.title} · ${hhmm(start)}` });
                  }}
                  onDrop={(e) => { if (!editing || !dragSource) return; e.preventDefault(); const src = dragSource; dragSource = null; dropSource(i, Math.min(1440 - SNAP, snap(at(e).min)), src); }}>
                  {/* authorised hours */}
                  {/* tint in empty space, plus a bar in the left gutter above the cards (the day is usually full of blocks) */}
                  {!hides.has('windows') && windows.filter((w) => w.day === i + 1).map((w, k) => (
                    <Fragment key={`w-${k}`}>
                      <div className="absolute inset-x-0 bg-white/[0.07] pointer-events-none" style={{ top: px(w.startMinute), height: px(w.endMinute - w.startMinute) }} />
                      <div className="absolute left-0 w-1.5 bg-emerald-300/50 rounded-r z-[13]" title={`Povolené vysielanie ${hhmm(w.startMinute)}–${hhmm(w.endMinute)}`}
                        style={{ top: px(w.startMinute), height: px(w.endMinute - w.startMinute) }} />
                    </Fragment>
                  ))}
                  {/* blocks covered by a higher priority: a striped lane each on the right edge, above what is on air */}
                  {cov.filter((c) => !hidden(c.o)).map(({ o, p, lane }) => {
                    const color = segById.get(o.segmentId)?.color ?? '#4b5563';
                    return <div key={`s-${o.key}`}
                      className={`absolute rounded-sm z-[12] ring-1 ring-black/40 ${canEdit(o) ? 'cursor-pointer hover:brightness-125' : ''}`}
                      style={{ ...p, right: 2 + lane * (LANE + 2), width: LANE, background: `repeating-linear-gradient(135deg, ${color} 0 4px, ${color}99 4px 8px)` }}
                      title={`${segById.get(o.segmentId)?.name ?? '?'} · ${o.ruleName} · ${clock(o.start)}–${clock(o.end)} · P${o.priority} (prekryté vyššou prioritou)`}
                      onClick={() => open(o)} />;
                  })}
                  {/* what is on air */}
                  {data?.onAir.map((a) => {
                    const p = place(a.start, a.end, d);
                    const o = data.occurrences.find((x) => x.key === a.key);
                    if (!p || !o || hidden(o)) return null;
                    const seg = segById.get(o.segmentId);
                    const r = ruleById.get(o.ruleId);
                    const single = kindOf(o) === 'single';
                    const bad = unauthorised(o);
                    const can = !!r && canEdit(o);
                    const grab = editing && can;
                    const lastPiece = a.end === o.end && o.end <= addDays(d, 1);
                    // a single (one song, a few minutes) stays readable and above the blocks around it
                    const h = single ? Math.max(18, p.height) : p.height;
                    const right = 4 + lanesBeside(cov, a.start, a.end) * (LANE + 2);
                    const part = a.pct < 100 ? `${Math.round(a.pct)} %` : null;
                    const room = `(100% - ${6 + right}px)`;
                    return (
                      <div key={`a-${a.key}-${a.start}`}
                        title={`${seg?.name} · ${single ? 'súbor, hrá od začiatku do konca' : `${o.ruleName} · priorita ${o.priority}${part ? ` · ${part} skladieb` : ''}`}${bad ? ' · MIMO POVOLENÉHO ČASU' : ''}`}
                        className={`absolute rounded-md ${part ? 'px-1' : 'px-1.5'} text-[11px] leading-tight text-white overflow-hidden shadow transition-opacity ${single ? 'z-[11] ring-1 ring-white/60' : 'z-10'} ${grab ? 'cursor-grab active:cursor-grabbing touch-none' : can ? 'cursor-pointer hover:brightness-110' : ''} ${movingId === o.ruleId ? 'opacity-30' : ''} ${bad ? 'ring-2 ring-amber-400' : ''}`}
                        style={{ top: p.top, height: h, left: `calc(6px + ${room} * ${a.off / 100})`, width: `calc(${room} * ${a.pct / 100} - ${a.off + a.pct < 99.9 ? 2 : 0}px)`, background: bad ? '#b45309' : seg?.color ?? '#4b5563' }}
                        onClick={() => { if (!grab) open(o); }}
                        onPointerDown={(e) => {
                          if (!grab || e.button !== 0) return;
                          e.preventDefault(); e.stopPropagation();
                          const pt = at(e);
                          const startIdx = Math.floor((o.start - week) / DAY);
                          setDrag({ type: 'move', rule: r!, o, grab: (pt.idx - startIdx) * 1440 + pt.min - r!.startMinute, idx: startIdx, start: r!.startMinute, moved: false });
                        }}>
                        {h >= 14 && <div className={`font-semibold truncate ${single && h < 24 ? "" : "pt-0.5"}`}>
                          {bad && <FontAwesomeIcon icon={faTriangleExclamation} className="mr-1 text-amber-200" />}
                          {single && <FontAwesomeIcon icon={faFileAudio} className="mr-1 opacity-80" />}{seg?.name ?? '?'}
                        </div>}
                        {h > 30 && part && <div className="font-semibold opacity-90 truncate">{part}</div>}
                        {h > (part ? 44 : 30) && <div className="opacity-80 truncate">{clock(a.start)}–{clock(a.end)}{bad ? ' · nepovolený čas' : single ? '' : ` · P${o.priority}`}</div>}
                        {grab && lastPiece && !single && (
                          <div className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize flex justify-center items-end pb-0.5"
                            onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); setDrag({ type: 'resize', rule: r!, o, idx0: Math.floor((o.start - week) / DAY), length: r!.lengthMin, moved: false }); }}>
                            <span className="w-6 h-0.5 rounded bg-white/70" />
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {/* Live markers: planned studio broadcasts */}
                  {lives.map((o) => {
                    const p = place(o.start, o.end, d);
                    if (!p) return null;
                    const bad = unauthorised(o);
                    const seg = segById.get(o.segmentId);
                    return (
                      <div key={`l-${o.key}`} onClick={() => open(o)}
                        title={`Naživo: ${seg?.name ?? ''}${bad ? ' · MIMO POVOLENÉHO ČASU' : ''}`}
                        className={`absolute left-1.5 right-1 rounded-md border-2 border-dashed px-1.5 text-[11px] leading-tight font-semibold overflow-hidden z-[15] ${canEdit(o) ? 'cursor-pointer' : ''} ${bad ? 'border-amber-400 bg-amber-500/25 text-amber-100' : 'border-red-400 bg-red-500/20 text-red-100'}`}
                        style={p}>
                        {p.height >= 14 && <div className="truncate pt-0.5"><FontAwesomeIcon icon={bad ? faTriangleExclamation : faTowerBroadcast} className="mr-1" />{seg?.name ?? 'Naživo'}</div>}
                        {p.height > 30 && <div className="opacity-80 truncate font-normal">{bad ? 'nepovolený čas' : `${clock(o.start)}–${clock(o.end)}`}</div>}
                      </div>
                    );
                  })}
                  {/* when the studio was really connected */}
                  {!hides.has('sessions') && data?.sessions.map((s) => {
                    const p = place(s.start, Math.max(s.end, s.start + 60_000), d);
                    if (!p) return null;
                    const ok = planned(s);
                    return <div key={`x-${s.id}`} className={`absolute left-0 w-1.5 rounded-r z-20 ${ok ? 'bg-red-500' : 'bg-amber-400'} ${s.running ? 'animate-pulse' : ''}`} style={{ top: p.top, height: Math.max(4, p.height) }}
                      title={`${s.input === 'extra' ? 'Vysielanie z terénu' : 'Štúdio naživo'} ${clock(s.start)}–${s.running ? 'teraz' : clock(s.end)}${ok ? '' : ' · nebolo v kalendári'}`} />;
                  })}
                  {ghost && ghost.idx === i && (
                    <div className="absolute left-1.5 right-1 rounded-md border-2 border-dashed border-white/80 px-1.5 text-[11px] text-white font-semibold overflow-hidden z-30 pointer-events-none"
                      style={{ top: px(ghost.start), height: Math.max(10, px(Math.min(ghost.length, 1440 - ghost.start))), background: `${ghost.color}cc` }}>
                      <div className="truncate pt-0.5">{ghost.label}</div>
                    </div>
                  )}
                  {now >= d && now < addDays(d, 1) && <div className="absolute left-0 right-0 h-0.5 bg-red-500 z-20 pointer-events-none" style={{ top: ((now - d) / DAY) * 24 * hour }} />}
                </div>
              ); })}
            </div>
          </div>
        </div>
        {editing && <SourcePanel height={24 * hour + 73} onDragEnd={() => { dragSource = null; setDropAt(null); }} />}
      </div>

      {editor && ('block' in editor
        ? <BlockDrawer kind={editor.block} rule={editor.rule} seg={editor.rule ? segById.get(editor.rule.segmentId) : undefined} init={editor.init} stream={stream} windows={windows} onClose={() => setEditor(null)} onSaved={load} />
        : <RuleDrawer rule={editor.rule} init={editor.init} at={editor.at} segments={segs} stream={stream} onClose={() => setEditor(null)} onSaved={load} />)}
    </>
  );
}

/** Things to drag onto the calendar: library tracks, or episodes straight from the CMS (fetched when dropped). */
function SourcePanel({ height, onDragEnd }: { height: number; onDragEnd: () => void }) {
  const [tab, setTab] = useState<'library' | 'cms'>('library');
  const [q, setQ] = useState('');
  const [tracks, setTracks] = useState<Track[]>([]);
  useEffect(() => { api<Track[]>('/api/tracks').then(setTracks).catch(() => {}); }, []);
  const eps = useCmsEpisodes(q, tab === 'cms');
  const f = q.trim().toLowerCase();
  const shown = tracks.filter((t) => !f || `${t.title} ${t.artist ?? ''} ${t.folder} ${t.genres.join(' ')}`.toLowerCase().includes(f)).slice(0, 200);
  const start = (e: React.DragEvent, s: Source) => { dragSource = s; e.dataTransfer.setData('text/plain', s.title); e.dataTransfer.effectAllowed = 'copy'; };
  const row = 'flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-gray-700/60 cursor-grab active:cursor-grabbing';
  return (
    <div className="card p-3 w-72 flex-shrink-0 hidden lg:flex flex-col" style={{ height }}>
      <h2 className="card-title">Pretiahni do kalendára</h2>
      <div className="card-hint">Súbor zahrá od začiatku do konca, nad všetkými playlistami.</div>
      <Segmented value={tab} onChange={(v) => { setTab(v); setQ(''); }} options={[{ value: 'library', label: 'Knižnica', icon: faMusic }, { value: 'cms', label: 'Epizódy z CMS', icon: faPodcast }]} />
      <SearchBox value={q} onChange={setQ} placeholder={tab === 'cms' ? 'Hľadať epizódu…' : 'Hľadať v knižnici…'} className="mt-2 py-1.5 px-2.5 text-xs" />
      <div className="flex-1 min-h-0 overflow-auto mt-2 space-y-0.5 -mx-1 px-1">
        {tab === 'library' ? <>
          {shown.map((t) => (
            <div key={t.id} draggable className={row} onDragStart={(e) => start(e, { trackId: t.id, title: t.title, durationSec: t.durationSec })} onDragEnd={onDragEnd}>
              <FontAwesomeIcon icon={faGripVertical} className="text-[10px] text-gray-600" />
              <PlayButton track={t} />
              <KindIcon kind={t.kind} />
              <div className="min-w-0 flex-1">
                <TrackTitle track={t} className="text-xs text-white" />
                <div className="text-[11px] text-gray-400 truncate">{[t.artist, t.folder].filter(Boolean).join(' · ') || '—'}</div>
              </div>
              <span className="text-[11px] text-gray-400 tabular-nums">{dur(t.durationSec)}</span>
            </div>
          ))}
          {!shown.length && <div className="empty">Nič sa nenašlo.</div>}
        </> : <>
          {eps.list?.map((e) => (
            <div key={e.id} draggable={e.hasAudio} className={e.hasAudio ? row : 'flex items-center gap-2 px-2 py-1.5 opacity-40'} title={e.hasAudio ? '' : 'Epizóda nemá v CMS audio'}
              onDragStart={(ev) => start(ev, { episodeId: e.id, title: e.title, durationSec: e.durationSec ?? 3600 })} onDragEnd={onDragEnd}>
              <FontAwesomeIcon icon={faGripVertical} className="text-[10px] text-gray-600" />
              <span className="w-6 h-6 rounded-md bg-cyan-500/15 text-cyan-300 flex items-center justify-center text-[10px] flex-shrink-0"><FontAwesomeIcon icon={faPodcast} /></span>
              <div className="min-w-0 flex-1">
                <div className="text-xs text-white truncate">{e.title}</div>
                <div className="text-[11px] text-gray-400 truncate">{episodeDate(e.date)}</div>
              </div>
              {e.durationSec != null && <span className="text-[11px] text-gray-400 tabular-nums">{dur(e.durationSec)}</span>}
            </div>
          ))}
          {eps.err && <div className="text-xs text-red-300 p-2">{eps.err}</div>}
          {!eps.list && !eps.err && <div className="empty">Načítavam z CMS…</div>}
          {eps.list && !eps.list.length && <div className="empty">Nič sa nenašlo.</div>}
        </>}
      </div>
    </div>
  );
}
