'use client';
import { useEffect, useMemo, useState } from 'react';
import { api, clock, DAYS, type Occurrence, type Segment } from './api';

const HOUR_PX = 48;
const DAY = 86_400_000;

function monday(t: number) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}
const addDays = (t: number, n: number) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };

/** Week view. Solid blocks = on air; faded = scheduled but covered by a higher priority. Empty = Default. */
export default function CalendarView({ streams }: { streams: string[] }) {
  const [stream, setStream] = useState(streams[0] ?? 'tlis');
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

  /** Pieces of a time range that fall on the given day, as top/height in px. */
  const place = (start: number, end: number, day: number) => {
    const next = addDays(day, 1);
    const a = Math.max(start, day), b = Math.min(end, next);
    if (b <= a) return null;
    const scale = (24 * HOUR_PX) / (next - day); // DST days are 23/25 h long
    return { top: (a - day) * scale, height: Math.max(14, (b - a) * scale) };
  };

  return (
    <>
      <div className="row between" style={{ marginBottom: 16 }}>
        <div>
          <h1>Kalendár</h1>
          <p className="sub" style={{ margin: 0 }}>Plné bloky hrajú, priesvitné prekrýva vyššia priorita. Prázdne miesta hrá Default.</p>
        </div>
        <div className="row">
          {streams.length > 1 && (
            <select className="input" value={stream} onChange={(e) => setStream(e.target.value)}>
              {streams.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
          <button className="btn" onClick={() => setWeek(addDays(week, -7))}>‹</button>
          <button className="btn" onClick={() => setWeek(monday(Date.now()))}>Tento týždeň</button>
          <button className="btn" onClick={() => setWeek(addDays(week, 7))}>›</button>
        </div>
      </div>
      <div className="cal">
        <div className="cal-head" />
        {days.map((d, i) => (
          <div key={d} className={`cal-head ${d === todayStart ? 'today' : ''}`}>
            {DAYS[i]} {new Date(d).getDate()}.{new Date(d).getMonth() + 1}.
          </div>
        ))}
        <div className="cal-hours">{Array.from({ length: 24 }, (_, h) => <div key={h}>{h ? `${h}:00` : ''}</div>)}</div>
        {days.map((d) => (
          <div key={d} className={`cal-day ${d === todayStart ? 'today' : ''}`}>
            {data?.occurrences.map((o) => {
              const p = place(o.start, o.end, d);
              if (!p) return null;
              const seg = segById.get(o.segmentId);
              return (
                <div key={`s-${o.key}`} className="ev shadow" style={{ ...p, background: seg?.color ?? '#555' }} title={`${seg?.name} · priorita ${o.priority}`} />
              );
            })}
            {data?.onAir.map((a) => {
              const p = place(a.start, a.end, d);
              const o = data.occurrences.find((x) => x.key === a.key);
              if (!p || !o) return null;
              const seg = segById.get(o.segmentId);
              return (
                <div key={`a-${a.key}-${a.start}`} className="ev air" style={{ ...p, background: seg?.color ?? '#555' }}
                  title={`${seg?.name} · ${o.ruleName} · priorita ${o.priority}`}>
                  <div><b>{seg?.name ?? '?'}</b></div>
                  {p.height > 28 && <div className="t">{clock(a.start)}–{clock(a.end)} · P{o.priority}</div>}
                </div>
              );
            })}
            {now >= d && now < addDays(d, 1) && <div className="now-line" style={{ top: ((now - d) / DAY) * 24 * HOUR_PX }} />}
          </div>
        ))}
      </div>
    </>
  );
}
