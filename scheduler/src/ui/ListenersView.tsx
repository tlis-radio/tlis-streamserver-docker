'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, type Me } from './api';

interface Live { sessionId: number; listenerId: number; mount: string; ip: string; userAgent: string; since: number; sessions: number; isBot: boolean; botReason: string | null; override: 'human' | 'bot' | null }
interface Stats {
  live: Live[];
  series: { at: number; humans: number; total: number }[]; bucket: number;
  segments: { name: string; avg: number; peak: number; minutes: number }[];
  daily: { day: number; listeners: number; hours: number; avgMin: number; peak: number; bots: number }[];
  bots: { id: number; ip: string; userAgent: string; sessions: number; hours: number; reason: string | null; override: string | null; lastSeen: number }[];
  mounts: string[];
}

const since = (t: number) => { const m = Math.floor((Date.now() - t) / 60_000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
/** "Mozilla/5.0 (iPhone; ...) ... Safari" → "iPhone · Safari" */
function shortUa(ua: string) {
  if (!ua) return '(prázdny)';
  const os = /iPhone|iPad|Android|Windows|Mac OS X|Linux/.exec(ua)?.[0]?.replace('Mac OS X', 'Mac') ?? '';
  const br = /Edg|OPR|Firefox|Chrome|Safari|VLC|Lavf|curl|python|RadioTools/i.exec(ua)?.[0]?.replace('Edg', 'Edge').replace('OPR', 'Opera') ?? ua.slice(0, 30);
  return [os, br].filter(Boolean).join(' · ');
}

export default function ListenersView({ me }: { me: Me }) {
  const [days, setDays] = useState(1);
  const [s, setS] = useState<Stats | null>(null);
  const [err, setErr] = useState('');
  const [showBots, setShowBots] = useState(false);

  const load = useCallback(() => api<Stats>(`/api/listeners?days=${days}`).then((x) => { setS(x); setErr(''); }).catch((e) => setErr(e.message)), [days]);
  useEffect(() => { load(); const id = setInterval(load, 30_000); return () => clearInterval(id); }, [load]);

  const verdict = async (id: number, override: 'human' | 'bot' | null) => { await api(`/api/listeners/${id}`, { method: 'PATCH', json: { override } }); load(); };
  const humansNow = s?.live.filter((l) => !l.isBot).length ?? 0;
  const live = s?.live.filter((l) => showBots || !l.isBot) ?? [];
  const today = s?.daily[0];

  return (
    <>
      <div className="row between" style={{ marginBottom: 16 }}>
        <div>
          <h1>Poslucháči</h1>
          <p className="sub" style={{ margin: 0 }}>Z Icecastu každých 30 s. Rovnaká IP + prehliadač = jeden poslucháč, aj keď sa pripája znova.</p>
        </div>
        <div className="row">
          {[1, 7, 30].map((d) => <button key={d} className={`chip ${days === d ? 'on' : ''}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => setDays(d)}>{d === 1 ? '24 h' : `${d} dní`}</button>)}
        </div>
      </div>
      {err && <p className="err">{err}</p>}

      <div className="grid stats">
        <Stat label="Práve počúva (ľudia)" value={s ? humansNow : '…'} />
        <Stat label="Boti práve teraz" value={s ? (s.live.length - humansNow) : '…'} />
        <Stat label="Dnes unikátnych" value={today?.listeners ?? '—'} />
        <Stat label="Dnes hodín počúvania" value={today?.hours ?? '—'} />
        <Stat label="Dnes priemerne" value={today ? `${today.avgMin} min` : '—'} />
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <h2>Priebeh <span className="muted small">ľudia (červená) · všetky spojenia (sivá)</span></h2>
        {s && <Chart series={s.series} bucket={s.bucket} />}
      </div>

      <div className="split" style={{ gridTemplateColumns: '1fr 1fr', marginBottom: 12 }}>
        <div className="card">
          <h2>Po dňoch</h2>
          <table>
            <thead><tr><th>Deň</th><th>Unikátni</th><th>Hodiny</th><th>Ø relácia</th><th>Špička</th><th>Boti</th></tr></thead>
            <tbody>
              {s?.daily.map((d) => (
                <tr key={d.day}><td>{new Date(d.day).toLocaleDateString('sk-SK', { weekday: 'short', day: 'numeric', month: 'numeric' })}</td>
                  <td>{d.listeners}</td><td>{d.hours}</td><td>{d.avgMin} min</td><td>{d.peak}</td><td className="muted">{d.bots}</td></tr>
              ))}
              {s && !s.daily.length && <tr><td colSpan={6} className="muted">Zatiaľ žiadne dáta.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="card">
          <h2>Podľa segmentu</h2>
          <table>
            <thead><tr><th>Segment</th><th>Ø ľudí</th><th>Špička</th><th>Vysielané</th></tr></thead>
            <tbody>
              {s?.segments.map((x) => <tr key={x.name}><td>{x.name}</td><td>{x.avg}</td><td>{x.peak}</td><td className="muted">{Math.round(x.minutes / 6) / 10} h</td></tr>)}
              {s && !s.segments.length && <tr><td colSpan={4} className="muted">Zatiaľ žiadne dáta.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <div className="row between" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Práve pripojení</h2>
          <label className="row small muted"><input type="checkbox" checked={showBots} onChange={(e) => setShowBots(e.target.checked)} /> zobraziť botov</label>
        </div>
        <table>
          <thead><tr><th>IP</th><th>Zariadenie</th><th>Mount</th><th>Pripojený</th><th>Spojení</th><th /></tr></thead>
          <tbody>
            {live.map((l) => (
              <tr key={l.sessionId} style={l.isBot ? { opacity: .5 } : undefined}>
                <td>{l.ip}</td>
                <td title={l.userAgent}>{shortUa(l.userAgent)}{l.isBot && <span className="chip" style={{ marginLeft: 6 }} title={l.botReason ?? ''}>bot</span>}</td>
                <td className="muted">{l.mount}</td>
                <td>{since(l.since)}</td>
                <td className="muted">{l.sessions}</td>
                <td style={{ textAlign: 'right' }}>{me.manageAll && (
                  <button className="btn ghost small" onClick={() => verdict(l.listenerId, l.isBot ? 'human' : 'bot')}>{l.isBot ? 'je človek' : 'je bot'}</button>
                )}</td>
              </tr>
            ))}
            {s && !live.length && <tr><td colSpan={6} className="muted">Nikto.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2>Boti <span className="muted small">{s?.bots.length ?? 0}</span></h2>
        <table>
          <thead><tr><th>IP</th><th>User agent</th><th>Prečo</th><th>Spojení</th><th>Hodín</th><th /></tr></thead>
          <tbody>
            {s?.bots.map((b) => (
              <tr key={b.id}>
                <td>{b.ip}</td><td className="small" style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={b.userAgent}>{b.userAgent || '(prázdny)'}</td>
                <td className="small">{b.reason}</td><td>{b.sessions}</td><td>{b.hours}</td>
                <td style={{ textAlign: 'right' }}>{me.manageAll && <>
                  <button className="btn ghost small" onClick={() => verdict(b.id, 'human')}>je človek</button>
                  {b.override && <button className="btn ghost small" onClick={() => verdict(b.id, null)}>automaticky</button>}
                </>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="card stat"><div className="label">{label}</div><div className="value">{value}</div></div>;
}

/** Plain SVG area chart, no library. */
function Chart({ series, bucket }: { series: Stats['series']; bucket: number }) {
  if (series.length < 2) return <p className="muted small">Málo dát na graf.</p>;
  const W = 1000, H = 180, P = 24;
  const t0 = series[0].at, t1 = series[series.length - 1].at;
  const max = Math.max(1, ...series.map((p) => p.total));
  const x = (t: number) => P + ((t - t0) / Math.max(1, t1 - t0)) * (W - 2 * P);
  const y = (v: number) => H - P - (v / max) * (H - 2 * P);
  const line = (k: 'humans' | 'total') => series.map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(1)},${y(p[k]).toFixed(1)}`).join('');
  const area = `${line('humans')}L${x(t1)},${H - P}L${x(t0)},${H - P}Z`;
  const label = (t: number) => bucket < 3_600_000
    ? new Date(t).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' })
    : new Date(t).toLocaleDateString('sk-SK', { day: 'numeric', month: 'numeric' });
  const ticks = Array.from({ length: 6 }, (_, i) => t0 + ((t1 - t0) * i) / 5);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }}>
      {[0, .5, 1].map((f) => <g key={f}>
        <line x1={P} x2={W - P} y1={y(max * f)} y2={y(max * f)} stroke="var(--g700)" strokeWidth={1} />
        <text x={2} y={y(max * f) + 4} fontSize={11} fill="var(--g400)">{Math.round(max * f)}</text>
      </g>)}
      <path d={line('total')} fill="none" stroke="var(--g600)" strokeWidth={1.5} />
      <path d={area} fill="rgba(220,38,38,.18)" />
      <path d={line('humans')} fill="none" stroke="var(--red-hi)" strokeWidth={2} />
      {ticks.map((t) => <text key={t} x={x(t)} y={H - 4} fontSize={11} fill="var(--g400)" textAnchor="middle">{label(t)}</text>)}
    </svg>
  );
}
