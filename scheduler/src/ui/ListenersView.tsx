'use client';
import { useCallback, useEffect, useState } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { api, type Me } from './api';
import { FilterBar, StatCard } from './dash';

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
const RANGES = [{ d: 1, label: '24 hodín' }, { d: 7, label: '7 dní' }, { d: 30, label: '30 dní' }];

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
  const fmt = (t: number) => s && s.bucket < 3_600_000
    ? new Date(t).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' })
    : new Date(t).toLocaleDateString('sk-SK', { month: 'short', day: 'numeric', hour: days <= 7 ? '2-digit' : undefined });

  return (
    <>
      <FilterBar title="Poslucháči">
        {RANGES.map((r) => <button key={r.d} className={days === r.d ? 'pill-on' : 'pill'} onClick={() => setDays(r.d)}>{r.label}</button>)}
      </FilterBar>
      {err && <div className="rounded-md bg-red-900/50 p-3 mb-4 text-sm text-red-200">{err}</div>}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
        <StatCard label="Práve počúva" value={s ? humansNow : '…'} accent="blue" />
        <StatCard label="Boti práve teraz" value={s ? s.live.length - humansNow : '…'} />
        <StatCard label="Dnes unikátnych" value={today?.listeners ?? '—'} accent="purple" />
        <StatCard label="Dnes hodín počúvania" value={today?.hours ?? '—'} accent="orange" />
        <StatCard label="Dnes priemerne" value={today ? `${today.avgMin} min` : '—'} />
      </div>

      <div className="card mb-4">
        <h2 className="card-title">Poslucháči v čase</h2>
        <div className="card-hint">Najviac súbežných poslucháčov v danom úseku. Boti sú v sivej čiare navyše.</div>
        {s && s.series.length > 1 ? (
          <ResponsiveContainer width="100%" height={320}>
            <LineChart data={s.series}>
              <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
              <XAxis dataKey="at" stroke="#9CA3AF" tickFormatter={fmt} />
              <YAxis stroke="#9CA3AF" allowDecimals={false} />
              <Tooltip contentStyle={{ backgroundColor: '#1F2937', border: 'none', borderRadius: '8px' }} labelStyle={{ color: '#fff' }}
                labelFormatter={(v) => new Date(Number(v)).toLocaleString('sk-SK')} />
              <Legend />
              <Line type="monotone" dataKey="humans" stroke="#3B82F6" name="Ľudia" strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="total" stroke="#6B7280" name="Všetky spojenia" strokeWidth={1.5} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        ) : <div className="empty">Pre zvolené obdobie nie sú dostupné žiadne dáta.</div>}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
        <div className="card">
          <h2 className="card-title">Po dňoch</h2>
          <div className="card-hint">Len ľudia. Ø = priemerná dĺžka počúvania.</div>
          {s?.daily.length ? (
            <table className="table">
              <thead><tr><th>Deň</th><th>Unikátni</th><th>Hodiny</th><th>Ø</th><th>Špička</th><th>Boti</th></tr></thead>
              <tbody>
                {s.daily.map((d) => (
                  <tr key={d.day}>
                    <td>{new Date(d.day).toLocaleDateString('sk-SK', { weekday: 'short', day: 'numeric', month: 'numeric' })}</td>
                    <td className="font-semibold text-purple-400">{d.listeners}</td><td>{d.hours}</td><td>{d.avgMin} min</td>
                    <td className="text-blue-400">{d.peak}</td><td className="text-gray-500">{d.bots}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <div className="empty">Žiadne dáta</div>}
        </div>
        <div className="card">
          <h2 className="card-title">Podľa segmentu</h2>
          <div className="card-hint">Priemer a špička ľudí, kým segment hral.</div>
          {s?.segments.length ? (
            <div className="space-y-1.5">
              {s.segments.map((x, i) => (
                <div key={x.name} className="flex items-center justify-between gap-3 p-2.5 bg-gray-700 rounded-lg">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="text-sm font-bold text-gray-400 w-5 flex-shrink-0">#{i + 1}</div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white truncate">{x.name}</div>
                      <div className="text-xs text-gray-400">špička {x.peak} · {Math.round(x.minutes / 6) / 10} h vo vysielaní</div>
                    </div>
                  </div>
                  <div className="text-sm font-bold text-purple-400 flex-shrink-0">{x.avg}</div>
                </div>
              ))}
            </div>
          ) : <div className="empty">Žiadne dáta</div>}
        </div>
      </div>

      <div className="card mb-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="card-title">Práve pripojení</h2>
            <div className="text-gray-400 text-xs">Rovnaká IP a prehliadač = jeden poslucháč, aj keď sa pripája znova.</div>
          </div>
          <label className="flex items-center gap-2 text-xs text-gray-400"><input type="checkbox" className="accent-red-600" checked={showBots} onChange={(e) => setShowBots(e.target.checked)} /> aj boti</label>
        </div>
        {live.length ? (
          <table className="table">
            <thead><tr><th>IP</th><th>Zariadenie</th><th>Mount</th><th>Pripojený</th><th>Spojení</th><th /></tr></thead>
            <tbody>
              {live.map((l) => (
                <tr key={l.sessionId} className={l.isBot ? 'opacity-50' : ''}>
                  <td className="font-mono text-xs">{l.ip}</td>
                  <td title={l.userAgent}>{shortUa(l.userAgent)}{l.isBot && <span className="badge ml-2" title={l.botReason ?? ''}>bot</span>}</td>
                  <td className="text-gray-400 text-xs">{l.mount}</td>
                  <td className="text-xs">{since(l.since)}</td>
                  <td className="text-gray-400 text-xs">{l.sessions}</td>
                  <td className="text-right">{me.manageAll && (
                    <button className="btn-ghost" onClick={() => verdict(l.listenerId, l.isBot ? 'human' : 'bot')}>{l.isBot ? 'je človek' : 'je bot'}</button>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <div className="empty">Nikto nie je pripojený.</div>}
      </div>

      <div className="card">
        <h2 className="card-title">Boti</h2>
        <div className="card-hint">Prázdny alebo nástrojový prehliadač, viac ako 8 h bez prestávky, pravidelné reconnecty alebo veľa spojení naraz.</div>
        {s?.bots.length ? (
          <table className="table">
            <thead><tr><th>IP</th><th>User agent</th><th>Prečo</th><th>Spojení</th><th>Hodín</th><th /></tr></thead>
            <tbody>
              {s.bots.map((b) => (
                <tr key={b.id}>
                  <td className="font-mono text-xs">{b.ip}</td>
                  <td className="text-xs max-w-xs truncate" title={b.userAgent}>{b.userAgent || '(prázdny)'}</td>
                  <td className="text-xs text-gray-400">{b.reason}</td><td>{b.sessions}</td><td>{b.hours}</td>
                  <td className="text-right whitespace-nowrap">{me.manageAll && <>
                    <button className="btn-ghost" onClick={() => verdict(b.id, 'human')}>je človek</button>
                    {b.override && <button className="btn-ghost" onClick={() => verdict(b.id, null)}>automaticky</button>}
                  </>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <div className="empty">Žiadni boti.</div>}
      </div>
    </>
  );
}
