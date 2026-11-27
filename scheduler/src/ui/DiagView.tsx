'use client';
// Stav systému: is everything running, who talks to whom and how much, and only the problems.
import { useEffect, useState } from 'react';
import { api } from './api';
import { Badge, Card, DataTable, ErrorBox, Loading, PageBar, TitleCell, type Column } from './kit';

type Container = { name: string; ok: boolean; startedAt: number | null; lastSeen: number | null; rssMb: number | null; cpuPct: number | null; lagMs: number | null };
type LinkRow = {
  link: string; from: string; to: string; perDay: number; today: number; errors24h: number; avgMs: number | null; maxMs: number | null;
  last: number | null; quiet: boolean; endpoints: { endpoint: string; perDay: number }[];
};
type UserRow = { user: string; link: string; requests: number; perDay: number; errors: number };
type Problem = { id: number; container: string; link: string; message: string; detail: string | null; count: number; firstAt: number; lastAt: number };
export type DiagReport = { now: number; days: number; issues: string[]; containers: Container[]; links: LinkRow[]; users: UserRow[]; problems: Problem[] };

const num = new Intl.NumberFormat('sk-SK', { notation: 'compact', maximumFractionDigits: 1 });
const n = (v: number) => num.format(v);
const period = (days: number) => (days < 1.5 ? 'za posledný deň' : `za posledných ${Math.round(days)} dní`);
const dash = <span className="text-gray-600">—</span>;

export function ago(t: number | null, now: number) {
  if (!t) return '—';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return `pred ${s} s`;
  if (s < 3600) return `pred ${Math.round(s / 60)} min`;
  if (s < 86400) return `pred ${Math.round(s / 3600)} h`;
  return new Date(t).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function uptime(t: number | null, now: number) {
  if (!t) return '—';
  const m = Math.round((now - t) / 60000);
  return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
}

const ROLE: Record<string, string> = { playout: 'odpovedá Liquidsoapu', web: 'UI, API, poslucháči', all: 'všetko v jednom' };
const LINK_LABEL: Record<string, string> = { ui: 'prehliadač', agent: 'agent', website: 'web', liquidsoap: 'liquidsoap', icecast: 'icecast', cms: 'cms' };

/** One line: fine, or what is wrong right now. */
export function HealthLine({ issues }: { issues: string[] }) {
  return issues.length === 0
    ? <div className="bg-gray-800 border-l-2 border-green-500 border-b border-b-gray-700 px-3 py-2 text-sm text-green-300">Všetko beží. Žiadny problém za poslednú hodinu.</div>
    : <div className="bg-gray-800 border-l-2 border-red-500 border-b border-b-gray-700 px-3 py-2 text-sm text-red-200 space-y-0.5">{issues.map((x, i) => <div key={i}>{x}</div>)}</div>;
}

export function ContainersCard({ list, now }: { list: Container[]; now: number }) {
  const cols: Column<Container>[] = [
    { key: 'name', head: 'Kontajner', main: true, cell: (c) => <TitleCell title={c.name} sub={ROLE[c.name]} /> },
    { key: 'ok', head: 'Stav', cell: (c) => (c.ok ? <Badge tone="green">beží</Badge> : <Badge tone="red" title={c.lastSeen ? `naposledy ${ago(c.lastSeen, now)}` : undefined}>neodpovedá</Badge>) },
    { key: 'up', head: 'Beží', num: true, cell: (c) => (c.ok ? uptime(c.startedAt, now) : dash) },
    { key: 'ram', head: 'RAM', num: true, cell: (c) => (c.ok ? `${c.rssMb} MB` : dash) },
    { key: 'cpu', head: 'CPU', num: true, cell: (c) => (c.ok ? `${c.cpuPct} %` : dash) },
    { key: 'lag', head: 'Oneskorenie', num: true, title: 'Ako dlho čaká event loop: nad 200 ms je kontajner preťažený.', cell: (c) => (c.ok ? <span className={c.lagMs! > 200 ? 'text-red-400' : ''}>{c.lagMs} ms</span> : dash) },
  ];
  return <Card flush title="Kontajnery"><DataTable rows={list} columns={cols} rowKey={(c) => c.name} /></Card>;
}

export function useDiag() {
  const [r, setR] = useState<DiagReport | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    const load = () => api<DiagReport>('/api/diag').then((x) => { setR(x); setErr(''); }).catch((e) => setErr(e.message));
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, []);
  return { r, err };
}

export default function DiagView() {
  const { r, err } = useDiag();
  if (!r) return <><PageBar title="Stav systému" />{err ? <ErrorBox>{err}</ErrorBox> : <Loading text="Načítavam diagnostiku…" />}</>;
  const now = r.now;

  const links: Column<LinkRow>[] = [
    {
      key: 'link', head: 'Spojenie', main: true,
      cell: (l) => (
        <div className="min-w-0 max-w-[60ch]">
          <div className={l.quiet ? 'text-red-400' : 'text-white'}>{l.from} → {l.to}</div>
          {l.endpoints.length > 0 && <div className="text-[11px] text-gray-500 truncate" title={l.endpoints.map((e) => `${e.endpoint} ${n(e.perDay)}`).join('\n')}>{l.endpoints.map((e) => `${e.endpoint.replace(/^GET /, '')} ${n(e.perDay)}`).join(' · ')}</div>}
        </div>
      ),
    },
    { key: 'perDay', head: '⌀ za deň', num: true, cell: (l) => (l.perDay ? n(l.perDay) : dash) },
    { key: 'today', head: 'Dnes', num: true, cell: (l) => (l.today ? n(l.today) : dash) },
    { key: 'err', head: 'Chyby 24 h', num: true, cell: (l) => (l.errors24h ? <span className="text-red-400 font-semibold">{l.errors24h}</span> : <span className="text-gray-600">0</span>) },
    { key: 'ms', head: '⌀ / max odozva', num: true, hide: 'md', cell: (l) => (l.avgMs == null ? dash : <span className="text-gray-400">{l.avgMs} / {l.maxMs} ms</span>) },
    { key: 'last', head: 'Naposledy', num: true, cell: (l) => <span className={l.quiet ? 'text-red-400' : 'text-gray-400'}>{ago(l.last, now)}</span> },
  ];
  const users: Column<UserRow>[] = [
    { key: 'user', head: 'Používateľ', main: true, cell: (u) => <TitleCell title={u.user} sub={LINK_LABEL[u.link] ?? u.link} /> },
    { key: 'perDay', head: '⌀ za deň', num: true, cell: (u) => n(u.perDay) },
    { key: 'all', head: 'Spolu', num: true, cell: (u) => <span className="text-gray-400">{n(u.requests)}</span> },
    { key: 'err', head: 'Chyby', num: true, cell: (u) => <span className={u.errors ? 'text-red-400' : 'text-gray-600'}>{u.errors}</span> },
  ];
  const problems: Column<Problem>[] = [
    { key: 'last', head: 'Naposledy', className: 'whitespace-nowrap tabular-nums', cell: (p) => <span className={now - p.lastAt < 3_600_000 ? 'text-red-400' : 'text-gray-400'}>{ago(p.lastAt, now)}</span> },
    { key: 'where', head: 'Kde', className: 'whitespace-nowrap', cell: (p) => <span className="flex gap-1"><Badge>{p.container}</Badge><Badge>{LINK_LABEL[p.link] ?? p.link}</Badge></span> },
    { key: 'what', head: 'Čo', main: true, cell: (p) => <span className="break-all">{p.message}</span> },
    { key: 'count', head: 'Koľkokrát', num: true, cell: (p) => <span className="text-gray-400">{p.count}×{p.count > 1 && <span className="text-[11px] text-gray-500"> od {ago(p.firstAt, now)}</span>}</span> },
  ];

  return (
    <>
      <PageBar title="Stav systému" />
      <ErrorBox>{err}</ErrorBox>
      <HealthLine issues={r.issues} />

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-3 mb-3 items-start">
        <Card flush className="xl:col-span-3" title="Spojenia" hint={`Priemer ${period(r.days)}. Červené = chyby za 24 h alebo spojenie, ktoré stíchlo.`}>
          <DataTable rows={r.links} columns={links} rowKey={(l) => l.link} />
        </Card>
        <div className="xl:col-span-2 space-y-3 min-w-0">
          <ContainersCard list={r.containers} now={now} />
          <Card flush title="Najaktívnejší používatelia" hint={`Požiadavky na web ${period(r.days)}, cez prihlásenie alebo API kľúč.`}>
            <DataTable rows={r.users} columns={users} rowKey={(u) => `${u.user}|${u.link}`} empty="Zatiaľ nikto." pageSize={10} />
          </Card>
        </div>
      </div>

      <Card flush title="Problémy" hint="Len zlyhania za 30 dní, najnovšie hore. Opakujúci sa problém je jeden riadok s počtom, klik ukáže detail.">
        <DataTable rows={r.problems} columns={problems} rowKey={(p) => p.id} empty="Žiadne problémy za posledných 30 dní."
          expand={(p) => (
            <>
              <div className="text-[11px] text-gray-400 mb-1">Prvýkrát {new Date(p.firstAt).toLocaleString('sk-SK')} · naposledy {new Date(p.lastAt).toLocaleString('sk-SK')}</div>
              <pre className="text-[11px] text-gray-300 whitespace-pre-wrap break-all max-h-64 overflow-auto">{p.detail ?? 'Bez ďalších detailov.'}</pre>
            </>
          )} />
      </Card>
    </>
  );
}
