'use client';
import { useEffect, useState } from 'react';
import { api, clock, type Occurrence } from './api';
import { FilterBar, StatCard } from './dash';

interface Status {
  mounts: { mount: string; listeners: number; title: string | null }[];
  icecastError: string | null;
  lastScheduled: { kind: string; startedAt: number | null; title: string | null; artist: string | null; segment: string | null } | null;
  onAir: { stream: string; rule: Occurrence | null }[];
}

export default function Overview() {
  const [s, setS] = useState<Status | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    const load = () => api<Status>('/api/status').then((x) => { setS(x); setErr(''); }).catch((e) => setErr(e.message));
    load();
    const id = setInterval(load, 15_000);
    return () => clearInterval(id);
  }, []);

  const total = s?.mounts.reduce((a, m) => a + m.listeners, 0) ?? 0;
  const main = s?.mounts.find((m) => m.mount === '/tlis.mp3');
  const last = s?.lastScheduled;

  return (
    <>
      <FilterBar title="Prehľad" />
      {err && <div className="rounded-md bg-red-900/50 p-3 mb-4 text-sm text-red-200">{err}</div>}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
        <StatCard label="Poslucháči práve teraz" value={s ? total : '…'} accent="blue" />
        {(s?.onAir ?? [{ stream: 'tlis', rule: null }]).map((o) => (
          <StatCard key={o.stream} label={s && s.onAir.length > 1 ? `Segment na ${o.stream}` : 'Segment na vysielaní'}
            value={s ? (o.rule ? o.rule.ruleName : 'Default') : '…'} accent="red" />
        ))}
        <StatCard label="Práve hrá" value={main?.title ?? '—'} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card">
          <h2 className="card-title">Posledná položka z plánovača</h2>
          <div className="card-hint">Čo kurátor naposledy poslal do vysielania.</div>
          {last?.title ? (
            <div className="flex items-center justify-between gap-3 p-2.5 bg-gray-700 rounded-lg">
              <div className="min-w-0">
                <div className="text-sm font-medium text-white truncate">{last.title}</div>
                <div className="text-xs text-gray-400">{[last.artist, last.segment].filter(Boolean).join(' · ')}</div>
              </div>
              <div className="text-xs text-gray-400 flex-shrink-0">{last.startedAt ? clock(last.startedAt) : 'vo fronte'}</div>
            </div>
          ) : <div className="empty">Zatiaľ nič.</div>}
        </div>

        <div className="card">
          <h2 className="card-title">Mountpointy</h2>
          <div className="card-hint">Zdroje na Icecaste a ich poslucháči.</div>
          {s?.icecastError && <div className="text-xs text-red-400 mb-2">Icecast nedostupný: {s.icecastError}</div>}
          {s && s.mounts.length > 0 ? (
            <div className="space-y-1.5">
              {s.mounts.map((m) => (
                <div key={m.mount} className="flex items-center justify-between gap-3 p-2.5 bg-gray-700 rounded-lg">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-white">{m.mount}</div>
                    <div className="text-xs text-gray-400 truncate">{m.title ?? '—'}</div>
                  </div>
                  <div className="text-sm font-bold text-blue-400 flex-shrink-0">{m.listeners}</div>
                </div>
              ))}
            </div>
          ) : <div className="empty">Žiadne aktívne zdroje.</div>}
        </div>
      </div>
    </>
  );
}
