'use client';
import { useEffect, useMemo, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronLeft, faChevronRight, faLayerGroup } from '@fortawesome/free-solid-svg-icons';
import { api, clock, DAYS, type Occurrence, type Segment } from './api';
import { FilterBar } from './dash';
import { streamCrumbs, useNav } from './nav';

const HOUR_PX = 48;
const DAY = 86_400_000;

function monday(t: number) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}
const addDays = (t: number, n: number) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };

/** Week view of one mountpoint. Solid blocks = on air; faded = covered by a higher priority. Empty = its Default. */
export default function CalendarView() {
  const nav = useNav();
  const stream = nav.route.stream!;
  const cur = nav.streams.find((s) => s.name === stream);
  const [week, setWeek] = useState(() => monday(Date.now()));
  const [data, setData] = useState<{ occurrences: Occurrence[]; onAir: { key: string; start: number; end: number }[] } | null>(null);
  const [segs, setSegs] = useState<Segment[]>([]);
  const [now, setNow] = useState(Date.now());

  useEffect(() => { api<Segment[]>('/api/segments').then(setSegs).catch(() => {}); }, []);
  useEffect(() => {
    api<typeof data>(`/api/calendar?stream=${stream}&from=${week}&to=${addDays(week, 7)}`).then(setData).catch(() => setData(null));
  }, [week, stream]);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(id); }, []);

  const segById = useMemo(() => new Map(segs.map((s) => [s.id, s])), [segs]);
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const todayStart = new Date(now).setHours(0, 0, 0, 0);
  const range = `${new Date(week).toLocaleDateString('sk-SK', { day: 'numeric', month: 'numeric' })} – ${new Date(addDays(week, 6)).toLocaleDateString('sk-SK', { day: 'numeric', month: 'numeric', year: 'numeric' })}`;
  const def = segById.get(cur?.defaultSegmentId ?? -1);

  /** Pieces of a time range that fall on the given day, as top/height in px. */
  const place = (start: number, end: number, day: number) => {
    const next = addDays(day, 1);
    const a = Math.max(start, day), b = Math.min(end, next);
    if (b <= a) return null;
    const scale = (24 * HOUR_PX) / (next - day); // DST days are 23/25 h long
    return { top: (a - day) * scale, height: Math.max(16, (b - a) * scale) };
  };

  return (
    <>
      <FilterBar crumbs={streamCrumbs(nav, 'calendar')}>
        <span className="text-xs text-gray-400 mx-1">{range}</span>
        <button className="pill" onClick={() => setWeek(addDays(week, -7))} title="Predošlý týždeň"><FontAwesomeIcon icon={faChevronLeft} /></button>
        <button className="pill" onClick={() => setWeek(monday(Date.now()))}>Tento týždeň</button>
        <button className="pill" onClick={() => setWeek(addDays(week, 7))} title="Ďalší týždeň"><FontAwesomeIcon icon={faChevronRight} /></button>
      </FilterBar>

      <div className="card p-0 overflow-hidden">
        <div className="px-4 pt-4 pb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="card-title">Týždeň na /{stream}.mp3</h2>
            <div className="text-gray-400 text-xs">
              Plné bloky hrajú, priesvitné prekrýva vyššia priorita. Prázdne miesta hrá {def?.name ?? 'Default'}.
              {cur?.isMain && ' Živé vysielanie zo štúdia má prednosť pred všetkým.'}
            </div>
          </div>
          <button className="btn flex-shrink-0" onClick={() => nav.go({ view: 'segments', stream })}><FontAwesomeIcon icon={faLayerGroup} /> Segmenty a pravidlá</button>
        </div>
        <div className="overflow-x-auto">
          <div className="grid min-w-[760px]" style={{ gridTemplateColumns: '48px repeat(7, 1fr)' }}>
            <div className="border-b border-gray-700" />
            {days.map((d, i) => (
              <div key={d} className={`px-2 py-2 text-center text-xs border-b border-l border-gray-700 ${d === todayStart ? 'text-white font-semibold' : 'text-gray-400'}`}>
                {DAYS[i]} <span className={d === todayStart ? 'text-red-400' : ''}>{new Date(d).getDate()}.{new Date(d).getMonth() + 1}.</span>
              </div>
            ))}
            <div className="cal-hours">
              {Array.from({ length: 24 }, (_, h) => <div key={h} className="text-[10px] text-gray-500 text-right pr-2 -translate-y-1.5">{h ? `${h}:00` : ''}</div>)}
            </div>
            {days.map((d) => (
              <div key={d} className={`cal-col border-l border-gray-700 ${d === todayStart ? 'bg-red-500/5' : ''}`}>
                {data?.occurrences.map((o) => {
                  const p = place(o.start, o.end, d);
                  if (!p) return null;
                  return <div key={`s-${o.key}`} className="absolute left-1 right-1 rounded-md opacity-25" style={{ ...p, background: segById.get(o.segmentId)?.color ?? '#4b5563' }} />;
                })}
                {data?.onAir.map((a) => {
                  const p = place(a.start, a.end, d);
                  const o = data.occurrences.find((x) => x.key === a.key);
                  if (!p || !o) return null;
                  const seg = segById.get(o.segmentId);
                  return (
                    <div key={`a-${a.key}-${a.start}`} className="absolute left-1 right-1 rounded-md px-2 py-1 text-[11px] text-white overflow-hidden shadow z-10"
                      style={{ ...p, background: seg?.color ?? '#4b5563' }} title={`${seg?.name} · ${o.ruleName} · priorita ${o.priority}`}>
                      <div className="font-semibold truncate">{seg?.name ?? '?'}</div>
                      {p.height > 30 && <div className="opacity-80 truncate">{clock(a.start)}–{clock(a.end)} · P{o.priority}</div>}
                    </div>
                  );
                })}
                {now >= d && now < addDays(d, 1) && <div className="absolute left-0 right-0 h-0.5 bg-red-500 z-20" style={{ top: ((now - d) / DAY) * 24 * HOUR_PX }} />}
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

