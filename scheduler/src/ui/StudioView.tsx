'use client';
// Štúdio (the technician's home): what is live right now, the stream, the listeners, the outgoing bitrate, and whether
// the website and the curator itself are up.
import { useEffect, useState } from 'react';
import { api, clock, type Occurrence } from './api';
import { ContainersCard, HealthLine, uptime, useDiag } from './DiagView';
import { Badge, Card, DataTable, ErrorBox, PageBar, Row, Rows, Stat, Stats, TitleCell, type Column } from './kit';
import { useNav } from './nav';

interface Mount { mount: string; listeners: number; peak: number; title: string | null; kbps: number | null; since: number | null }
interface Status {
  now: number;
  mounts: Mount[];
  icecastError: string | null;
  lastScheduled: { kind: string; startedAt: number | null; title: string | null; artist: string | null; segment: string | null } | null;
  onAir: { stream: string; rule: Occurrence | null }[];
  live: { input: 'studio' | 'extra'; since: number } | null;
  site: { url: string; ok: boolean; status: number | null; ms: number | null; error: string | null; at: number };
}
type MountRow = { name: string; title: string; isMain: boolean; src?: Mount; rule: Occurrence | null };

const mbit = (kbps: number) => (kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbit/s` : `${kbps} kbit/s`);

export default function StudioView() {
  const nav = useNav();
  const diag = useDiag();
  const [s, setS] = useState<Status | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    const load = () => api<Status>('/api/status').then((x) => { setS(x); setErr(''); }).catch((e) => setErr(e.message));
    load();
    const id = setInterval(load, 10_000);
    return () => clearInterval(id);
  }, []);

  const total = s?.mounts.reduce((a, m) => a + m.listeners, 0) ?? 0;
  const out = s?.mounts.reduce((a, m) => a + m.listeners * (m.kbps ?? 0), 0) ?? 0;
  const main = s?.mounts.find((m) => m.mount === `/${nav.streams.find((x) => x.isMain)?.name ?? 'tlis'}.mp3`);
  const last = s?.lastScheduled;
  const now = s?.now ?? Date.now();

  const rows: MountRow[] = nav.streams.map((st) => ({
    name: st.name, title: st.title, isMain: st.isMain,
    src: s?.mounts.find((m) => m.mount === `/${st.name}.mp3`),
    rule: s?.onAir.find((o) => o.stream === st.name)?.rule ?? null,
  }));
  // studio inputs and anything else on Icecast that is not one of our mountpoints
  const extra = s?.mounts.filter((m) => !nav.streams.some((st) => m.mount === `/${st.name}.mp3`)) ?? [];

  const cols: Column<MountRow>[] = [
    { key: 'mount', head: 'Mountpoint', cell: (m) => <TitleCell title={`/${m.name}.mp3`} sub={m.title} /> },
    { key: 'state', head: 'Stav', cell: (m) => (m.src ? <Badge tone="green">vysiela</Badge> : <Badge tone={s ? 'red' : 'gray'}>{s ? 'nevysiela' : '…'}</Badge>) },
    { key: 'air', head: 'Na vysielaní', main: true, cell: (m) => <TitleCell title={m.src?.title ?? '—'} sub={m.rule ? `${m.rule.ruleName} · do ${clock(m.rule.end)}` : 'Default'} /> },
    { key: 'listeners', head: 'Poslucháči', num: true, cell: (m) => <span className="font-semibold text-blue-400">{m.src?.listeners ?? 0}</span> },
    { key: 'peak', head: 'Špička', num: true, title: 'Najviac naraz od spustenia streamu', cell: (m) => m.src?.peak ?? '—' },
    { key: 'kbps', head: 'Bitrate', num: true, hide: 'md', cell: (m) => (m.src?.kbps ? `${m.src.kbps} kbit/s` : '—') },
    { key: 'out', head: 'Tok von', num: true, hide: 'md', title: 'Poslucháči × bitrate', cell: (m) => (m.src?.kbps ? mbit(m.src.listeners * m.src.kbps) : '—') },
    { key: 'up', head: 'Beží', num: true, hide: 'lg', cell: (m) => uptime(m.src?.since ?? null, now) },
  ];

  return (
    <>
      <PageBar title="Štúdio" />
      <ErrorBox>{err}</ErrorBox>
      {s?.icecastError && <ErrorBox>Icecast nedostupný: {s.icecastError}</ErrorBox>}

      <Stats className="md:grid-cols-3 xl:grid-cols-5">
        <Stat label="Vysielanie" tone={s?.live ? 'red' : 'white'}
          value={!s ? '…' : s.live ? (s.live.input === 'extra' ? 'Naživo mimo štúdia' : 'Naživo zo štúdia') : 'Automat (kurátor)'}
          sub={s?.live ? `od ${clock(s.live.since)} · ${uptime(s.live.since, now)}` : 'štúdio nie je pripojené'} />
        <Stat label="Práve hrá" value={main?.title ?? '—'} sub={last?.segment ? `segment ${last.segment}` : undefined} />
        <Stat label="Poslucháči práve teraz" tone="blue" value={s ? total : '…'} sub={main ? `špička ${main.peak} na hlavnom streame` : undefined} onClick={() => nav.go({ view: 'listeners' })} />
        <Stat label="Odchádzajúci tok" tone="orange" value={s ? mbit(out) : '…'} sub="poslucháči × bitrate" />
        <Stat label="Web tlis.sk" tone={!s ? 'white' : s.site.ok ? 'green' : 'red'}
          value={!s ? '…' : s.site.ok ? `beží · ${s.site.ms} ms` : `nebeží${s.site.status ? ` (${s.site.status})` : ''}`}
          sub={s ? (s.site.error ?? `overené o ${clock(s.site.at)}`) : undefined} />
      </Stats>

      <Card flush className="mb-3" title="Stream" hint="Zdroje na Icecaste. Tok von je odhad: poslucháči × bitrate.">
        <DataTable rows={rows} columns={cols} rowKey={(m) => m.name} onRow={(m) => nav.go({ view: 'calendar', stream: m.name })} />
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
        <div className="space-y-3 min-w-0">
          <Card title="Posledná položka z plánovača" hint="Čo kurátor naposledy poslal do vysielania.">
            {last?.title
              ? <Rows><Row title={last.title} sub={[last.artist, last.segment].filter(Boolean).join(' · ')} value={last.startedAt ? clock(last.startedAt) : 'vo fronte'} tone="gray" /></Rows>
              : <div className="empty">Zatiaľ nič.</div>}
          </Card>
          {extra.length > 0 && (
            <Card title="Ďalšie zdroje na Icecaste" hint="Vstupy zo štúdia a všetko, čo nie je náš mountpoint.">
              <Rows>{extra.map((m) => <Row key={m.mount} title={m.mount} sub={m.title ?? '—'} value={m.listeners} tone="blue" />)}</Rows>
            </Card>
          )}
        </div>
        <div className="min-w-0">
          {diag.r ? <><HealthLine issues={diag.r.issues} /><ContainersCard list={diag.r.containers} now={diag.r.now} /></> : diag.err ? <ErrorBox>{diag.err}</ErrorBox> : null}
        </div>
      </div>
    </>
  );
}
