'use client';
import { useEffect, useState } from 'react';
import { api, clock, type Occurrence } from './api';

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
    const load = () => api<Status>('/api/status').then(setS).catch((e) => setErr(e.message));
    load();
    const id = setInterval(load, 15_000);
    return () => clearInterval(id);
  }, []);

  const total = s?.mounts.reduce((a, m) => a + m.listeners, 0) ?? 0;
  const main = s?.mounts.find((m) => m.mount === '/tlis.mp3');
  return (
    <>
      <h1>Prehľad</h1>
      <p className="sub">Čo práve hrá a koľko ľudí počúva. Obnovuje sa každých 15 s.</p>
      {err && <p className="err">{err}</p>}
      <div className="grid stats">
        <Stat label="Poslucháči spolu" value={s ? total : '…'} />
        <Stat label="Práve hrá (Icecast)" value={main?.title ?? '—'} />
        {s?.onAir.map((o) => <Stat key={o.stream} label={s.onAir.length > 1 ? `Segment · ${o.stream}` : 'Segment'} value={o.rule ? o.rule.ruleName : 'Default'} />)}
        <Stat label="Od plánovača" value={s?.lastScheduled?.title
          ? `${s.lastScheduled.title}${s.lastScheduled.startedAt ? ` · ${clock(s.lastScheduled.startedAt)}` : ''}` : '—'} />
      </div>
      <div className="card">
        <h2>Mountpointy</h2>
        {s?.icecastError && <p className="err">Icecast nedostupný: {s.icecastError}</p>}
        <table>
          <thead><tr><th>Mount</th><th>Poslucháči</th><th>Titul</th></tr></thead>
          <tbody>
            {s?.mounts.map((m) => <tr key={m.mount}><td>{m.mount}</td><td>{m.listeners}</td><td className="muted">{m.title ?? '—'}</td></tr>)}
            {s && !s.mounts.length && <tr><td colSpan={3} className="muted">Žiadne aktívne zdroje.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="card stat"><div className="label">{label}</div><div className="value">{value}</div></div>;
}
