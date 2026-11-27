'use client';
import { useCallback, useEffect, useState } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { api, type Me } from './api';
import { Checkbox } from './controls';
import { Card, DataTable, Empty, ErrorBox, PageBar, Pills, Row, Stat, Stats, TitleCell, chart, type Column } from './kit';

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
const RANGES = [{ value: 1, label: '24 hodín' }, { value: 7, label: '7 dní' }, { value: 30, label: '30 dní' }];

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


  type Day = Stats['daily'][number];
  type Bot = Stats['bots'][number];
  const dayCols: Column<Day>[] = [
    { key: 'day', head: 'Deň', main: true, cell: (d) => new Date(d.day).toLocaleDateString('sk-SK', { weekday: 'short', day: 'numeric', month: 'numeric' }) },
    { key: 'uniq', head: 'Unikátni', num: true, cell: (d) => <span className="font-semibold text-purple-400">{d.listeners}</span> },
    { key: 'hours', head: 'Hodiny', num: true, cell: (d) => d.hours },
    { key: 'avg', head: 'Ø', num: true, title: 'Priemerná dĺžka počúvania', cell: (d) => `${d.avgMin} min` },
    { key: 'peak', head: 'Špička', num: true, cell: (d) => <span className="text-blue-400">{d.peak}</span> },
    { key: 'bots', head: 'Boti', num: true, cell: (d) => <span className="text-gray-500">{d.bots}</span> },
  ];
  const liveCols: Column<Live>[] = [
    { key: 'ua', head: 'Zariadenie', main: true, cell: (l) => <TitleCell title={<span title={l.userAgent}>{shortUa(l.userAgent)}{l.isBot && <span className="badge ml-2" title={l.botReason ?? ''}>bot</span>}</span>} sub={<span className="font-mono">{l.ip}</span>} /> },
    { key: 'mount', head: 'Mount', hide: 'md', className: 'text-gray-400 text-xs whitespace-nowrap', cell: (l) => l.mount },
    { key: 'since', head: 'Pripojený', num: true, cell: (l) => since(l.since) },
    { key: 'n', head: 'Spojení', num: true, hide: 'md', cell: (l) => <span className="text-gray-400">{l.sessions}</span> },
    { key: 'act', num: true, cell: (l) => me.manageAll && <button className="btn-ghost" onClick={() => verdict(l.listenerId, l.isBot ? 'human' : 'bot')}>{l.isBot ? 'je človek' : 'je bot'}</button> },
  ];
  const botCols: Column<Bot>[] = [
    { key: 'ua', head: 'User agent', main: true, cell: (b) => <div className="max-w-[70ch]"><TitleCell title={<span title={b.userAgent} className="text-gray-200 text-xs">{b.userAgent || '(prázdny)'}</span>} sub={<span className="font-mono">{b.ip}</span>} /></div> },
    { key: 'why', head: 'Prečo', hide: 'md', className: 'text-xs text-gray-400', cell: (b) => b.reason },
    { key: 'n', head: 'Spojení', num: true, cell: (b) => b.sessions },
    { key: 'h', head: 'Hodín', num: true, cell: (b) => b.hours },
    { key: 'act', num: true, cell: (b) => me.manageAll && <>
      <button className="btn-ghost" onClick={() => verdict(b.id, 'human')}>je človek</button>
      {b.override && <button className="btn-ghost" onClick={() => verdict(b.id, null)}>automaticky</button>}
    </> },
  ];

  return (
    <>
      <PageBar title="Poslucháči streamu"><Pills value={days} options={RANGES} onChange={setDays} /></PageBar>
      <ErrorBox>{err}</ErrorBox>

      <Stats className="md:grid-cols-5">
        <Stat label="Práve počúva" value={s ? humansNow : '…'} tone="blue" />
        <Stat label="Boti práve teraz" value={s ? s.live.length - humansNow : '…'} />
        <Stat label="Dnes unikátnych" value={today?.listeners ?? '—'} tone="purple" />
        <Stat label="Dnes hodín počúvania" value={today?.hours ?? '—'} tone="orange" />
        <Stat label="Dnes priemerne" value={today ? `${today.avgMin} min` : '—'} />
      </Stats>

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-3 mb-3 items-start">
        <Card className="xl:col-span-3" title="Poslucháči v čase" hint="Najviac súbežných poslucháčov v danom úseku. Boti sú v sivej čiare navyše.">
          {s && s.series.length > 1 ? (
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={s.series}>
                <CartesianGrid {...chart.grid} />
                <XAxis dataKey="at" {...chart.axis} tickFormatter={fmt} minTickGap={40} />
                <YAxis {...chart.axis} allowDecimals={false} width={32} />
                <Tooltip {...chart.tooltip} labelFormatter={(v) => new Date(Number(v)).toLocaleString('sk-SK')} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="humans" stroke={chart.color.blue} name="Ľudia" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="total" stroke={chart.color.gray} name="Všetky spojenia" strokeWidth={1.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          ) : <Empty>Pre zvolené obdobie nie sú dostupné žiadne dáta.</Empty>}
        </Card>
        <Card className="xl:col-span-2" title="Podľa segmentu" hint="Priemer a špička ľudí, kým segment hral.">
          {s?.segments.length ? (
            <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-1">
              {s.segments.map((x, i) => <Row key={x.name} rank={i + 1} title={x.name} sub={`špička ${x.peak} · ${Math.round(x.minutes / 6) / 10} h vo vysielaní`} value={x.avg} tone="purple" />)}
            </div>
          ) : <Empty />}
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-3 mb-3 items-start">
        <Card flush className="xl:col-span-3" title="Práve pripojení" hint="Rovnaká IP a prehliadač = jeden poslucháč, aj keď sa pripája znova."
          actions={<Checkbox checked={showBots} onChange={setShowBots} label="aj boti" />}>
          <DataTable rows={live} columns={liveCols} rowKey={(l) => l.sessionId} empty="Nikto nie je pripojený." pageSize={30} rowClass={(l) => (l.isBot ? 'opacity-50' : undefined)} />
        </Card>
        <Card flush className="xl:col-span-2" title="Po dňoch" hint="Len ľudia.">
          <DataTable rows={s?.daily ?? []} columns={dayCols} rowKey={(d) => d.day} pageSize={14} />
        </Card>
      </div>

      <Card flush title="Boti" hint="Prázdny alebo nástrojový prehliadač, viac ako 8 h bez prestávky, pravidelné reconnecty alebo veľa spojení naraz.">
        <DataTable rows={s?.bots ?? []} columns={botCols} rowKey={(b) => b.id} empty="Žiadni boti." pageSize={20} />
      </Card>
    </>
  );
}
