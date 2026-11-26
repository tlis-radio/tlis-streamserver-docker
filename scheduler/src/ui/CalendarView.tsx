'use client';
// Week view of one mountpoint. Solid blocks = on air; faded = covered by a higher priority. Empty = its Default.
// The whole day always fits the window (the hour height is computed from it). Clicking a block opens its rule in a
// drawer. In "Upravovať" mode you draw a new block on empty space, drag a block to move it and pull its bottom edge
// to change the length; everything snaps to 15 minutes.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronLeft, faChevronRight, faLayerGroup, faEye, faPen, faPlus } from '@fortawesome/free-solid-svg-icons';
import { api, clock, DAYS, hhmm, type Occurrence, type Rule, type Segment } from './api';
import { FilterBar } from './dash';
import { streamCrumbs, useNav } from './nav';
import { Segmented, ymd } from './controls';
import { toast } from './dialogs';
import RuleDrawer, { formToBody, ruleToForm, type RuleForm } from './RuleDrawer';

const DAY = 86_400_000;
const SNAP = 15;

function monday(t: number) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}
const addDays = (t: number, n: number) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };
const snap = (m: number) => Math.round(m / SNAP) * SNAP;
const isoDay = (t: number) => ((new Date(t).getDay() + 6) % 7) + 1;

type Drag =
  | { type: 'new'; idx: number; a: number; b: number }
  | { type: 'move'; rule: Rule; o: Occurrence; grab: number; idx: number; start: number; moved: boolean }
  | { type: 'resize'; rule: Rule; o: Occurrence; idx0: number; length: number; moved: boolean };
interface Ghost { idx: number; start: number; length: number; color: string; label: string }

export default function CalendarView() {
  const nav = useNav();
  const me = nav.me;
  const stream = nav.route.stream!;
  const cur = nav.streams.find((s) => s.name === stream);
  const [week, setWeek] = useState(() => monday(Date.now()));
  const [data, setData] = useState<{ occurrences: Occurrence[]; onAir: { key: string; start: number; end: number }[] } | null>(null);
  const [segs, setSegs] = useState<Segment[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [now, setNow] = useState(Date.now());
  const [mode, setMode] = useState<'view' | 'edit'>('view');
  const [hour, setHour] = useState(32);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hold, setHold] = useState<Ghost | null>(null); // keeps the dropped block in place until the reload lands
  const [editor, setEditor] = useState<{ rule?: Rule; init?: Partial<RuleForm> } | null>(null);
  const hoursEl = useRef<HTMLDivElement>(null);
  const cols = useRef<(HTMLDivElement | null)[]>([]);

  const load = useCallback(async () => {
    try {
      const [c, s, r] = await Promise.all([
        api<typeof data>(`/api/calendar?stream=${stream}&from=${week}&to=${addDays(week, 7)}`), api<Segment[]>('/api/segments'), api<Rule[]>('/api/rules'),
      ]);
      setData(c); setSegs(s); setRules(r);
    } catch (e) { toast((e as Error).message, 'err'); }
  }, [week, stream]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(id); }, []);

  // one hour = whatever makes 24 of them fill the rest of the window
  useLayoutEffect(() => {
    const fit = () => {
      const top = (hoursEl.current?.getBoundingClientRect().top ?? 180) + window.scrollY;
      setHour(Math.max(18, Math.floor((window.innerHeight - top - 28) / 24)));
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

  /** Pieces of a time range that fall on the given day, as top/height in px. */
  const place = (start: number, end: number, day: number) => {
    const next = addDays(day, 1);
    const a = Math.max(start, day), b = Math.min(end, next);
    if (b <= a) return null;
    const scale = (24 * hour) / (next - day); // DST days are 23/25 h long
    return { top: (a - day) * scale, height: Math.max(10, (b - a) * scale) };
  };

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
        const start = drawn ? Math.min(d.a, d.b) : Math.min(d.a, 1380);
        setEditor({ init: { repeat: 'weekly', days: [d.idx + 1], date: ymd(new Date(days[d.idx])), start: hhmm(start), lengthMin: drawn ? Math.max(SNAP, Math.abs(d.b - d.a)) : 60 } });
      } else if (!d.moved || !g) {
        if (d.type === 'move') setEditor({ rule: d.rule });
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

  const ghost = drag ? ghostOf(drag) : hold;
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
          <button className="btn-primary py-1.5 text-xs" onClick={() => setEditor({})}><FontAwesomeIcon icon={faPlus} /> Pravidlo</button>
        </>}
        <button className="btn" onClick={() => nav.go({ view: 'segments', stream })}><FontAwesomeIcon icon={faLayerGroup} /> Segmenty</button>
      </FilterBar>

      <div className="card p-0 overflow-hidden">
        <div className="px-4 py-2 text-xs text-gray-400 truncate border-b border-gray-700">
          {editing
            ? <span className="text-red-300">Ťahaj po prázdnom mieste = nové pravidlo · ťahaj blok = presun · ťahaj spodný okraj = dĺžka · klik = detail</span>
            : <>Plné bloky hrajú, priesvitné prekrýva vyššia priorita. Prázdne miesta hrá {def?.name ?? 'Default'}.{cur?.isMain && ' Živé vysielanie zo štúdia má prednosť.'}</>}
        </div>
        <div className="overflow-x-auto">
          <div className={`grid min-w-[760px] ${drag ? 'select-none' : ''}`} style={{ gridTemplateColumns: '44px repeat(7, 1fr)', ['--hour' as string]: `${hour}px` }}>
            <div className="border-b border-gray-700" />
            {days.map((d, i) => (
              <div key={d} className={`px-2 py-1.5 text-center text-xs border-b border-l border-gray-700 whitespace-nowrap ${d === todayStart ? 'text-white font-semibold' : 'text-gray-400'}`}>
                {DAYS[i]} <span className={d === todayStart ? 'text-red-400' : ''}>{new Date(d).getDate()}.{new Date(d).getMonth() + 1}.</span>
              </div>
            ))}
            <div ref={hoursEl} className="cal-hours">
              {Array.from({ length: 24 }, (_, h) => <div key={h} className="text-[10px] text-gray-500 text-right pr-1.5 -translate-y-1.5 tabular-nums">{h && h % labelEvery === 0 ? `${h}:00` : ''}</div>)}
            </div>
            {days.map((d, i) => (
              <div key={d} ref={(el) => { cols.current[i] = el; }}
                className={`cal-col border-l border-gray-700 ${d === todayStart ? 'bg-red-500/5' : ''} ${editing ? 'cursor-crosshair touch-none' : ''}`}
                onPointerDown={(e) => { if (!editing || e.button !== 0 || e.target !== e.currentTarget) return; e.preventDefault(); const m = snap(at(e).min); setDrag({ type: 'new', idx: i, a: m, b: m }); }}>
                {data?.occurrences.map((o) => {
                  const p = place(o.start, o.end, d);
                  if (!p) return null;
                  const r = ruleById.get(o.ruleId);
                  return <div key={`s-${o.key}`} className={`absolute left-1 right-1 rounded-md opacity-25 ${r && canEdit(o) ? 'cursor-pointer hover:opacity-40' : ''}`}
                    style={{ ...p, background: segById.get(o.segmentId)?.color ?? '#4b5563' }} title={`${segById.get(o.segmentId)?.name ?? '?'} · ${o.ruleName} · P${o.priority} (prekryté)`}
                    onClick={() => r && canEdit(o) && setEditor({ rule: r })} />;
                })}
                {data?.onAir.map((a) => {
                  const p = place(a.start, a.end, d);
                  const o = data.occurrences.find((x) => x.key === a.key);
                  if (!p || !o) return null;
                  const seg = segById.get(o.segmentId);
                  const r = ruleById.get(o.ruleId);
                  const can = !!r && canEdit(o);
                  const grab = editing && can;
                  const lastPiece = a.end === o.end && o.end <= addDays(d, 1);
                  return (
                    <div key={`a-${a.key}-${a.start}`} title={`${seg?.name} · ${o.ruleName} · priorita ${o.priority}`}
                      className={`absolute left-1 right-1 rounded-md px-1.5 text-[11px] leading-tight text-white overflow-hidden shadow z-10 transition-opacity ${grab ? 'cursor-grab active:cursor-grabbing touch-none' : can ? 'cursor-pointer hover:brightness-110' : ''} ${movingId === o.ruleId ? 'opacity-30' : ''}`}
                      style={{ ...p, background: seg?.color ?? '#4b5563' }}
                      onClick={() => { if (!grab && can) setEditor({ rule: r }); }}
                      onPointerDown={(e) => {
                        if (!grab || e.button !== 0) return;
                        e.preventDefault(); e.stopPropagation();
                        const pt = at(e);
                        const startIdx = Math.floor((o.start - week) / DAY);
                        setDrag({ type: 'move', rule: r!, o, grab: (pt.idx - startIdx) * 1440 + pt.min - r!.startMinute, idx: startIdx, start: r!.startMinute, moved: false });
                      }}>
                      {p.height >= 14 && <div className="font-semibold truncate pt-0.5">{seg?.name ?? '?'}</div>}
                      {p.height > 30 && <div className="opacity-80 truncate">{clock(a.start)}–{clock(a.end)} · P{o.priority}</div>}
                      {grab && lastPiece && (
                        <div className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize flex justify-center items-end pb-0.5"
                          onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); setDrag({ type: 'resize', rule: r!, o, idx0: Math.floor((o.start - week) / DAY), length: r!.lengthMin, moved: false }); }}>
                          <span className="w-6 h-0.5 rounded bg-white/70" />
                        </div>
                      )}
                    </div>
                  );
                })}
                {ghost && ghost.idx === i && (
                  <div className="absolute left-1 right-1 rounded-md border-2 border-dashed border-white/80 px-1.5 text-[11px] text-white font-semibold overflow-hidden z-30 pointer-events-none"
                    style={{ top: px(ghost.start), height: Math.max(10, px(Math.min(ghost.length, 1440 - ghost.start))), background: `${ghost.color}cc` }}>
                    <div className="truncate pt-0.5">{ghost.label}</div>
                  </div>
                )}
                {now >= d && now < addDays(d, 1) && <div className="absolute left-0 right-0 h-0.5 bg-red-500 z-20 pointer-events-none" style={{ top: ((now - d) / DAY) * 24 * hour }} />}
              </div>
            ))}
          </div>
        </div>
      </div>

      {editor && <RuleDrawer rule={editor.rule} init={editor.init} segments={segs} stream={stream} onClose={() => setEditor(null)} onSaved={load} />}
    </>
  );
}
