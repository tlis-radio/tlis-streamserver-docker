'use client';
// Stav systému: the environment as a map (who runs where, who talks to whom, what is flowing right now), a side panel
// with the details of whatever is selected, and a terminal at the bottom with the live requests and the errors.
// The map itself is hardcoded in infra.ts; this screen only puts live numbers on it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowsRotate, faExpand, faPause, faPlay, faTerminal, faTrash, faXmark } from '@fortawesome/free-solid-svg-icons';
import { api, clock, type Occurrence } from './api';
import InfraCanvas, { type CanvasApi, type GEdge, type GNode, type Health, type Picked } from './InfraCanvas';
import { EDGES, HOSTS, NODES, OTHERS, UNKNOWN_SLOT, address, type InfraEdge, type InfraNode, type LinkId } from './infra';
import { hms, pct, speedOf, speedText, type Overview } from './transcripts';
import { Badge, Card, DataTable, PageBar, Row, Rows, Tile, TitleCell, cx, type Column, type Tone } from './kit';

type Container = { name: string; ok: boolean; startedAt: number | null; lastSeen: number | null; rssMb: number | null; cpuPct: number | null; lagMs: number | null };
type LinkRow = {
  link: LinkId; from: string; to: string; perDay: number; today: number; errors24h: number; avgMs: number | null; maxMs: number | null;
  last: number | null; quiet: boolean; endpoints: { endpoint: string; perDay: number }[];
};
type UserRow = { user: string; link: string; requests: number; perDay: number; errors: number };
type Problem = { id: number; container: string; link: string; message: string; detail: string | null; count: number; firstAt: number; lastAt: number };
export type DiagReport = { now: number; days: number; issues: string[]; containers: Container[]; links: LinkRow[]; users: UserRow[]; problems: Problem[] };
type LogEntry = { seq: number; at: number; container: string; link: LinkId; out: boolean; request: string; status: number; ms: number; user: string };
type Resource = { name: string; kind: string; status: string; url: string | null; uuid: string | null; source: string | null; updatedAt: string | null };
const sameName = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const resourceHealth = (status: string): Health => (status.startsWith('running') ? (status.includes('unhealthy') ? 'bad' : 'ok') : status.startsWith('exited') || status.startsWith('degraded') ? 'bad' : 'unknown');
type Backup = { okAt: number | null; ok: boolean; problem: string | null; note: string | null; unknown?: boolean };
type Analytics = { configured: boolean; error: string | null; website: string | null; active: number | null; day: { visitors: number; visits: number; pageviews: number } | null; at: number };
type Infra = { configured: boolean; error: string | null; resources: Resource[]; backup?: Backup | null; analytics?: Analytics };
/** a backup older than this is a problem worth a red line */
const BACKUP_OLD = 8 * 86_400_000;
interface Status {
  now: number; icecastError: string | null;
  mounts: { mount: string; listeners: number; title: string | null }[];
  onAir: { stream: string; rule: Occurrence | null }[];
  live: { input: 'studio' | 'extra'; since: number } | null;
  site: { url: string; ok: boolean; status: number | null; ms: number | null; error: string | null; at: number };
}

const num = new Intl.NumberFormat('sk-SK', { notation: 'compact', maximumFractionDigits: 1 });
const n = (v: number) => num.format(v);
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

// "web" is tlis.sk; the curator's two containers are called by what they are
const CONTAINER: Record<string, { label: string; role: string; node: string }> = {
  playout: { label: 'Kurátor playout', role: 'odpovedá Liquidsoapu', node: 'playout' },
  web: { label: 'Kurátor app', role: 'rozhranie, API, poslucháči', node: 'web' },
  all: { label: 'Kurátor', role: 'všetko v jednom (vývoj)', node: 'web' },
};
const containerLabel = (name: string) => CONTAINER[name]?.label ?? name;

/** One line: fine, or what is wrong right now. */
export function HealthLine({ issues }: { issues: string[] }) {
  return issues.length === 0
    ? <div className="bg-gray-800 border-l-2 border-green-500 border-b border-b-gray-700 px-3 py-2 text-sm text-green-300">Všetko beží. Žiadny problém za poslednú hodinu.</div>
    : <div className="bg-gray-800 border-l-2 border-red-500 border-b border-b-gray-700 px-3 py-2 text-sm text-red-200 space-y-0.5">{issues.map((x, i) => <div key={i}>{x}</div>)}</div>;
}

export function ContainersCard({ list, now }: { list: Container[]; now: number }) {
  const cols: Column<Container>[] = [
    { key: 'name', head: 'Kontajner', main: true, cell: (c) => <TitleCell title={containerLabel(c.name)} sub={CONTAINER[c.name]?.role} /> },
    { key: 'ok', head: 'Stav', cell: (c) => (c.ok ? <Badge tone="green">beží</Badge> : <Badge tone="red" title={c.lastSeen ? `naposledy ${ago(c.lastSeen, now)}` : undefined}>neodpovedá</Badge>) },
    { key: 'up', head: 'Beží', num: true, cell: (c) => (c.ok ? uptime(c.startedAt, now) : dash) },
    { key: 'ram', head: 'RAM', num: true, cell: (c) => (c.ok ? `${c.rssMb} MB` : dash) },
    { key: 'cpu', head: 'CPU', num: true, hide: 'md', cell: (c) => (c.ok ? `${c.cpuPct} %` : dash) },
    { key: 'lag', head: 'Oneskorenie', num: true, hide: 'lg', title: 'Ako dlho čaká event loop: nad 200 ms je kontajner preťažený.', cell: (c) => (c.ok ? <span className={c.lagMs! > 200 ? 'text-red-400' : ''}>{c.lagMs} ms</span> : dash) },
  ];
  return <Card flush title="Kontajnery kurátora"><DataTable rows={list} columns={cols} rowKey={(c) => c.name} /></Card>;
}

export function useDiag() {
  const [r, setR] = useState<DiagReport | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    const load = () => api<DiagReport>('/api/diag').then((x) => { setR(x); setErr(''); }).catch((e) => setErr(e.message));
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, []);
  return { r, err };
}

function usePoll<T>(path: string, ms: number) {
  const [v, setV] = useState<T | null>(null);
  useEffect(() => {
    const load = () => api<T>(path).then(setV).catch(() => {});
    load();
    const t = setInterval(load, ms);
    return () => clearInterval(t);
  }, [path, ms]);
  return v;
}

const stored = <T,>(key: string, fallback: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; } };
const HEALTH_TEXT: Record<Health, { text: string; tone: Tone }> = {
  ok: { text: 'v poriadku', tone: 'green' }, bad: { text: 'problém', tone: 'red' }, idle: { text: 'ticho', tone: 'gray' }, unknown: { text: 'nemeriame', tone: 'gray' },
};

export default function DiagView() {
  const { r, err } = useDiag();
  const status = usePoll<Status>('/api/status', 10_000);
  const infra = usePoll<Infra>('/api/diag/infra', 60_000);
  // the transcription queue (light = without the list of episodes): the Prepisovač box shows how far it is
  const tr = usePoll<Overview>('/api/transcribe?light=1', 10_000);
  const [picked, setPicked] = useState<Picked>(null);
  const [term, setTerm] = useState(() => stored('tlis-diag-term', { open: true, height: 240 }));
  const canvas = useRef<CanvasApi>(null);
  useEffect(() => { try { localStorage.setItem('tlis-diag-term', JSON.stringify(term)); } catch { /* private mode */ } }, [term]);

  const now = r?.now ?? Date.now();
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const linkRow = (id?: LinkId) => r?.links.find((l) => l.link === id);
  const listeners = status?.mounts.reduce((a, m) => a + m.listeners, 0) ?? 0;

  // ---- live numbers onto the hardcoded map ----
  const model = useMemo(() => {
    const beat = (name: string) => r?.containers.find((c) => CONTAINER[c.name]?.node === name);
    const recently = (id: LinkId, ms = 10 * 60_000) => { const l = linkRow(id); return !!l?.last && now - l.last < ms; };
    const resources = infra?.resources ?? [];
    const resourceOf = (nd: InfraNode) => resources.find((x) => sameName(x.name, nd.coolify));
    const job = tr?.active[0];
    const worker = tr?.workers.find((w) => w.online);
    const health = (nd: InfraNode): Health => {
      if (nd.planned) return 'unknown';
      switch (nd.id) {
        case 'playout': case 'web': { const b = beat(nd.id); return !r ? 'unknown' : b ? (b.ok ? 'ok' : 'bad') : nd.id === 'playout' && r.containers.some((c) => c.name === 'all') ? 'ok' : 'bad'; }
        case 'icecast': return !status ? 'unknown' : status.icecastError ? 'bad' : 'ok';
        case 'liquidsoap': { const l = linkRow('liquidsoap'); return !l?.last ? 'unknown' : l.quiet ? 'bad' : 'ok'; }
        case 'cms': { const l = linkRow('cms'); return !l?.last ? 'unknown' : l.errors24h ? 'bad' : 'ok'; }
        case 'website': return !status ? 'unknown' : status.site.ok ? 'ok' : 'bad';
        // without a login it is simply not read; with one, an error is a problem and nobody on the site is quiet
        case 'analytics': { const a = infra?.analytics; return !a?.configured ? 'unknown' : a.error ? 'bad' : a.active ? 'ok' : 'idle'; }
        case 'studio': return status?.live ? 'ok' : 'idle';
        case 'listeners': return listeners ? 'ok' : 'idle';
        case 'browser': return recently('ui') ? 'ok' : 'idle';
        case 'agents': return recently('agent') ? 'ok' : 'idle';
        // paused or nothing to do is quiet, not broken; a job nobody is working on is
        case 'transcribe': return !tr ? 'unknown' : worker ? (tr.paused && !job ? 'idle' : 'ok') : tr.paused ? 'idle' : 'bad';
        case 'backup': { const res = resourceOf(nd); const b = infra?.backup; return res && resourceHealth(res.status) === 'bad' ? 'bad' : !b || b.unknown ? (res ? resourceHealth(res.status) : 'unknown') : b.problem || (b.okAt && now - b.okAt > BACKUP_OLD) || !b.ok ? 'bad' : 'ok'; }
        case 'backup-store': { const b = infra?.backup; return !b?.okAt ? 'unknown' : now - b.okAt > BACKUP_OLD ? 'bad' : 'ok'; }
        default: { const res = resourceOf(nd); return res ? resourceHealth(res.status) : 'unknown'; }
      }
    };
    const tag = (nd: InfraNode) => {
      const b = beat(nd.id);
      if (b?.ok) return `${b.rssMb} MB`;
      if (nd.id === 'listeners' && status) return String(listeners);
      if (nd.id === 'icecast' && status && !status.icecastError) return `${status.mounts.length} zdr.`;
      if (nd.id === 'website' && status?.site.ok) return `${status.site.ms} ms`;
      if (nd.id === 'studio' && status?.live) return 'naživo';
      if (nd.id === 'analytics' && infra?.analytics?.active != null) return `${infra.analytics.active} na webe`;
      if (nd.id === 'transcribe' && tr) return job ? `${pct(job.progressSec, job.durationSec)} %` : tr.paused ? 'pauza' : worker ? 'čaká' : 'offline';
      if (nd.id === 'data' && tr?.stats.episodes) return `${tr.stats.done}/${tr.stats.episodes}`;
      if ((nd.id === 'backup' || nd.id === 'backup-store') && infra?.backup?.okAt) return new Date(infra.backup.okAt).toLocaleDateString('sk-SK', { day: 'numeric', month: 'numeric', year: now - infra.backup.okAt > 300 * 86_400_000 ? 'numeric' : undefined });
      return undefined;
    };
    const nodes: GNode[] = NODES.map((nd) => ({
      id: nd.id, x: nd.x, y: nd.y, w: 200, h: 58, label: nd.label, sub: nd.role, kind: nd.kind, planned: nd.planned, group: nd.host, health: health(nd), tag: tag(nd),
      progress: nd.id === 'transcribe' && job ? job.progressSec / Math.max(1, job.durationSec) : undefined,
    }));
    // a Coolify resource that is one of our own boxes (infra.ts: coolify) is that box; when Coolify says it is down, so do we
    for (const g of nodes) {
      const nd = NODES.find((x) => x.id === g.id)!;
      const res = resourceOf(nd);
      if (res && resourceHealth(res.status) === 'bad') g.health = 'bad';
    }
    // data is as alive as whoever owns it
    for (const g of nodes) {
      const owner = NODES.find((x) => x.id === g.id)?.owner;
      if (owner && g.health === 'unknown') g.health = nodes.find((x) => x.id === owner)?.health ?? 'unknown';
    }
    // anything else Coolify runs on the host that the map does not know yet: a row under everything, no lines
    const others = resources.filter((x) => !NODES.some((nd) => sameName(nd.coolify, x.name)));
    const extraEdges: InfraEdge[] = [];
    others.forEach((x, i) => {
      const known = OTHERS[x.name];
      nodes.push({ id: `x:${x.name}`, ...UNKNOWN_SLOT(i), w: 200, h: 58, label: x.name, sub: known?.role ?? `${x.kind} · ${x.status}`, kind: 'container', group: 'vs03', health: resourceHealth(x.status) });
      known?.talksTo.forEach((t) => extraEdges.push({ id: `x:${x.name}>${t.to}`, from: `x:${x.name}`, to: t.to, kind: 'static', label: t.label, about: t.about }));
    });
    const infraEdges = [...EDGES, ...extraEdges];

    const minutesToday = Math.max(1, (now - new Date(now).setHours(0, 0, 0, 0)) / 60_000);
    const edges: GEdge[] = infraEdges.map((e) => {
      const base = { id: e.id, from: e.from, to: e.to, kind: e.kind, route: e.route, a: e.a, b: e.b, lane: e.lane, at: e.at, planned: e.planned };
      if (e.id === 'tr-web') {
        // not counted by diagnostics: it is busy exactly while an episode is being transcribed
        const h: Health = !tr ? 'unknown' : job && !job.stalled ? 'ok' : worker ? 'idle' : tr.paused ? 'idle' : 'bad';
        return { ...base, health: h, rate: h === 'ok' ? 6 : 0, label: job ? `prepisuje · ${pct(job.progressSec, job.durationSec)} %` : e.label };
      }
      if (e.kind === 'requests') {
        const l = linkRow(e.link);
        const h: Health = !l ? 'unknown' : l.quiet || l.errors24h ? 'bad' : l.last && now - l.last < 10 * 60_000 ? 'ok' : 'idle';
        return { ...base, health: h, rate: h === 'ok' ? (l!.today / minutesToday) : 0, label: l?.today ? `${e.label} · ${n(l.today)}× dnes` : e.label };
      }
      if (e.kind === 'audio') {
        const h: Health = e.id === 'studio-ls' ? (status?.live ? 'ok' : 'idle')
          : e.id === 'ls-ice' ? (!status ? 'unknown' : status.mounts.length ? 'ok' : 'bad')
            : listeners ? 'ok' : 'idle';
        return { ...base, health: h, rate: 0, label: e.id === 'ice-listeners' && status ? `${listeners} počúva` : e.label };
      }
      if (e.id === 'backup-store' && infra?.backup) {
        const b = infra.backup;
        return { ...base, health: b.okAt && now - b.okAt > BACKUP_OLD ? 'bad' : 'unknown', rate: 0, label: b.okAt ? `záloha ${ago(b.okAt, now)}` : e.label };
      }
      return { ...base, health: 'unknown', rate: 0, label: e.label };
    });
    return { nodes, edges, infraEdges };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r, status, infra, tr]);

  const groups = HOSTS.map((h) => ({ id: h.id, label: h.label, sub: `${h.address} · ${h.note}` }));
  const issues = r?.issues.length ?? 0;

  return (
    <>
      <PageBar title="Stav systému">
        <span className={cx('text-xs mr-1', err ? 'text-red-300' : !r ? 'text-gray-500' : issues ? 'text-red-300' : 'text-green-400')}>
          {err || (!r ? 'načítavam…' : issues ? `${issues} ${issues === 1 ? 'vec' : issues < 5 ? 'veci' : 'vecí'} na pozretie` : 'všetko beží')}
        </span>
        <button className="btn" onClick={() => canvas.current?.fit()} title="Zmestiť celú mapu (aj dvojklik na pozadie)"><FontAwesomeIcon icon={faExpand} /> Zmestiť</button>
        <button className="btn" onClick={() => canvas.current?.resetLayout()} title="Vrátiť krabice na pôvodné miesta"><FontAwesomeIcon icon={faArrowsRotate} /> Pôvodné rozloženie</button>
        <button className={term.open ? 'pill-on' : 'pill'} onClick={() => setTerm({ ...term, open: !term.open })}><FontAwesomeIcon icon={faTerminal} className="mr-1.5" />Terminál</button>
      </PageBar>

      {/* fills whatever is left of the window under the bar */}
      <div className="flex flex-col min-h-0 h-[calc(100dvh-93px)] md:h-[calc(100dvh-45px)]">
        <div className="flex flex-1 min-h-0">
          <div className="relative flex-1 min-w-0">
            <InfraCanvas ref={canvas} nodes={model.nodes} edges={model.edges} groups={groups} picked={picked} onPick={setPicked} storageKey="tlis-diag-layout-2" />
            <div className="absolute left-3 bottom-2 flex items-center gap-3 text-[11px] text-gray-500 pointer-events-none select-none">
              <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-blue-500" />požiadavky</span>
              <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-amber-500" />zvuk</span>
              <span className="flex items-center gap-1.5"><span className="w-4 border-t border-dotted border-gray-500" />nemerané / ticho</span>
              <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dotted border-red-500" />problém</span>
              <span className="flex items-center gap-1.5"><span className="w-3 h-2.5 rounded-sm border border-dashed border-gray-500" />plánované</span>
              <span className="hidden xl:inline">ťahaj = posun · koliesko = zoom · krabice sa dajú presúvať</span>
            </div>
          </div>
          <aside className="hidden md:block w-80 flex-shrink-0 border-l border-gray-700 bg-gray-800 overflow-y-auto">
            <Side picked={picked} setPicked={setPicked} r={r} status={status} infra={infra} tr={tr} now={now} origin={origin} listeners={listeners} model={model} />
          </aside>
        </div>
        {term.open && <Terminal height={term.height} setHeight={(height) => setTerm({ ...term, height })} onClose={() => setTerm({ ...term, open: false })} problems={r?.problems ?? []} now={now} />}
      </div>
    </>
  );
}

// ---------- side panel ----------

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="px-3 py-2.5 border-b border-gray-700">
    <h3 className="text-[10px] font-semibold uppercase tracking-wider text-gray-500 mb-1.5">{title}</h3>
    {children}
  </section>
);
const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex gap-3 py-0.5 text-xs">
    <span className="text-gray-500 w-24 flex-shrink-0">{label}</span>
    <span className="text-gray-200 min-w-0 break-words">{children}</span>
  </div>
);

function Side({ picked, setPicked, r, status, infra, tr, now, origin, listeners, model }: {
  picked: Picked; setPicked: (p: Picked) => void; r: DiagReport | null; status: Status | null; infra: Infra | null; tr: Overview | null; now: number; origin: string; listeners: number;
  model: { nodes: GNode[]; edges: GEdge[]; infraEdges: InfraEdge[] };
}) {
  const head = (title: string, sub: string, h?: Health) => (
    <header className="px-3 py-2.5 border-b border-gray-700 flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold text-white truncate">{title}</h2>
        <div className="text-xs text-gray-400">{sub}</div>
      </div>
      {h && <Badge tone={HEALTH_TEXT[h].tone}>{HEALTH_TEXT[h].text}</Badge>}
      {picked && <button onClick={() => setPicked(null)} title="Späť na prehľad" className="text-gray-500 hover:text-white px-1"><FontAwesomeIcon icon={faXmark} /></button>}
    </header>
  );
  const edgeRow = (e: InfraEdge) => {
    const g = model.edges.find((x) => x.id === e.id);
    const a = model.nodes.find((x) => x.id === e.from)?.label, b = model.nodes.find((x) => x.id === e.to)?.label;
    return <Row key={e.id} onClick={() => setPicked({ type: 'edge', id: e.id })} title={`${a} → ${b}`} sub={g?.label ?? e.label} tone={g?.health === 'bad' ? 'red' : 'gray'} value={g?.health === 'bad' ? '!' : undefined} />;
  };

  // ---- a box ----
  if (picked?.type === 'node') {
    const g = model.nodes.find((x) => x.id === picked.id);
    const nd = NODES.find((x) => x.id === picked.id);
    const host = HOSTS.find((h) => h.id === (nd?.host ?? g?.group));
    // what Coolify knows about the resource this box runs in
    const coolify = (res?: Resource) => res && (
      <Section title="V Coolify">
        <Fact label="Zdroj"><span className="font-mono">{res.name}</span> <span className="text-gray-500">· {res.kind}</span></Fact>
        <Fact label="Stav">{res.status}</Fact>
        {res.url && <Fact label="Doména"><span className="font-mono">{res.url}</span></Fact>}
        {res.source && <Fact label="Zostavené z"><span className="font-mono">{res.source}</span></Fact>}
        {res.updatedAt && <Fact label="Zmenené">{new Date(res.updatedAt).toLocaleString('sk-SK')}</Fact>}
        {res.uuid && <Fact label="ID"><span className="font-mono text-gray-400">{res.uuid}</span></Fact>}
      </Section>
    );
    if (!nd) {
      const res = infra?.resources.find((x) => `x:${x.name}` === picked.id);
      const known = res && OTHERS[res.name];
      return (
        <>
          {head(res?.name ?? picked.id, known?.role ?? 'beží na serveri, nie je súčasťou vysielania', g?.health)}
          {known && <Section title="Čo to je"><p className="text-xs text-gray-300 leading-relaxed">{known.about}</p></Section>}
          {coolify(res)}
          <Section title="Kde to je"><Fact label="Server">{host ? `${host.label} · ${host.address}` : '—'}</Fact></Section>
          <Section title="S kým hovorí">
            {model.infraEdges.some((e) => e.from === picked.id) ? <Rows>{model.infraEdges.filter((e) => e.from === picked.id).map(edgeRow)}</Rows>
              : <div className="text-xs text-gray-500">Zatiaľ nevieme. Doplní sa do infra.ts.</div>}
          </Section>
        </>
      );
    }
    const beat = r?.containers.find((c) => CONTAINER[c.name]?.node === nd.id);
    const kind = nd.planned ? 'zatiaľ neexistuje' : nd.host && nd.host !== 'vs03' ? 'mimo vs03' : nd.kind === 'container' ? 'kontajner' : nd.kind === 'volume' ? 'Docker volume' : nd.kind === 'db' ? 'databáza' : 'mimo našich serverov';
    return (
      <>
        {head(nd.label, `${nd.role} · ${kind}`, g?.health)}
        <Section title="Čo to je"><p className="text-xs text-gray-300 leading-relaxed">{nd.about}</p></Section>
        <Section title="Kde to je">
          {nd.internal && <Fact label="V sieti Dockeru"><span className="font-mono">{nd.internal}</span></Fact>}
          {nd.public && <Fact label="Z internetu"><span className="font-mono">{address(nd.public, origin)}</span></Fact>}
          <Fact label="Server">{host ? <>{host.label} <span className="text-gray-500">· {host.address}</span></> : 'nie je u nás'}</Fact>
        </Section>
        {coolify(infra?.resources.find((x) => sameName(x.name, nd.coolify)))}
        {beat && (
          <Section title="Práve teraz">
            <div className="grid grid-cols-2 gap-2">
              <Tile label="Beží" value={beat.ok ? uptime(beat.startedAt, now) : 'neodpovedá'} tone={beat.ok ? 'white' : 'red'} sub={beat.ok ? undefined : `naposledy ${ago(beat.lastSeen, now)}`} />
              <Tile label="Pamäť" value={beat.ok ? `${beat.rssMb} MB` : '—'} />
              <Tile label="CPU" value={beat.ok ? `${beat.cpuPct} %` : '—'} />
              <Tile label="Oneskorenie" value={beat.ok ? `${beat.lagMs} ms` : '—'} tone={beat.ok && beat.lagMs! > 200 ? 'red' : 'white'} sub="nad 200 ms je preťažený" />
            </div>
          </Section>
        )}
        {nd.id === 'icecast' && status && (
          <Section title="Práve teraz">
            {status.icecastError ? <div className="text-xs text-red-300">{status.icecastError}</div>
              : <Rows>{status.mounts.map((m) => <Row key={m.mount} title={m.mount} sub={m.title ?? '—'} value={m.listeners} tone="blue" />)}</Rows>}
          </Section>
        )}
        {nd.id === 'studio' && status && <Section title="Práve teraz"><div className="text-xs text-gray-300">{status.live ? `Vysiela ${status.live.input === 'extra' ? 'mimo štúdia' : 'zo štúdia'} od ${clock(status.live.since)}.` : 'Nie je pripojené, hrá automat.'}</div></Section>}
        {nd.id === 'listeners' && status && <Section title="Práve teraz"><div className="text-xs text-gray-300">{listeners} pripojených na Icecast.</div></Section>}
        {nd.id === 'transcribe' && tr && (
          <Section title="Práve teraz">
            {tr.active.length ? tr.active.map((a) => (
              <div key={a.episodeId} className="space-y-2">
                <div className="text-xs text-gray-200">{a.title}</div>
                <div className="w-full bg-gray-900/70 h-1 rounded-full overflow-hidden"><div className="h-full bg-blue-500" style={{ width: `${pct(a.progressSec, a.durationSec)}%` }} /></div>
                <div className="grid grid-cols-2 gap-2">
                  <Tile label="Prepis" value={`${pct(a.progressSec, a.durationSec)} %`} sub={`${hms(a.progressSec)} z ${hms(a.durationSec)}`} tone="blue" />
                  <Tile label="Rýchlosť" value={speedText(speedOf(a))} sub={`pracuje ${hms(a.workSec)}`} />
                </div>
              </div>
            )) : <div className="text-xs text-gray-300">{tr.paused ? 'Pozastavené.' : tr.workers.some((w) => w.online) ? 'Čaká na ďalšiu epizódu.' : 'Worker sa neozýva.'}</div>}
            <div className="grid grid-cols-2 gap-2 mt-2">
              <Tile label="Hotové epizódy" value={`${tr.stats.done} / ${tr.stats.episodes}`} sub={`${pct(tr.stats.doneSec, tr.stats.totalSec)} % archívu`} tone="green" />
              <Tile label="Vo fronte" value={tr.queue.filter((q) => !q.running).length} sub={tr.stats.failed ? `${tr.stats.failed} s chybou` : undefined} />
            </div>
          </Section>
        )}
        {nd.id === 'data' && tr && (
          <Section title="Čo v nej je z archívu">
            <div className="grid grid-cols-2 gap-2">
              <Tile label="Prepisy" value={`${tr.stats.done} / ${tr.stats.episodes}`} tone="green" />
              <Tile label="Highlighty" value={tr.stats.highlights} />
            </div>
          </Section>
        )}
        {(nd.id === 'backup' || nd.id === 'backup-store') && (
          <Section title="Posledná záloha">
            {!infra?.backup || infra.backup.unknown ? <div className="text-xs text-gray-500">Nevieme. {infra?.backup?.note ?? 'Kurátor nemá prístup k logu zálohovania (Coolify API).'}</div> : (
              <>
                <div className={cx('text-xs', infra.backup.okAt && now - infra.backup.okAt > BACKUP_OLD ? 'text-red-300' : 'text-gray-200')}>
                  {infra.backup.okAt ? `${new Date(infra.backup.okAt).toLocaleString('sk-SK')} (${ago(infra.backup.okAt, now)})` : infra.backup.ok ? 'Posledný beh skončil bez chyby, čas log neuvádza.' : 'V logu nie je žiadna dokončená záloha.'}
                </div>
                {infra.backup.okAt && now - infra.backup.okAt > BACKUP_OLD && <div className="text-xs text-red-300 mt-1">Je staršia ako týždeň.</div>}
                {infra.backup.problem && <div className="text-xs text-red-300 mt-1">Po nej chyba: {infra.backup.problem}</div>}
                {infra.backup.note && <div className="text-xs text-gray-500 mt-1">{infra.backup.note}</div>}
              </>
            )}
          </Section>
        )}
        {nd.id === 'analytics' && infra?.analytics && (
          <Section title="Návštevnosť tlis.sk">
            {!infra.analytics.configured ? <div className="text-xs text-gray-500">Nečítame. Kurátor nemá meno a heslo do Umami (UMAMI_USER, UMAMI_PASSWORD).</div>
              : infra.analytics.error ? <div className="text-xs text-red-300">{infra.analytics.error}</div> : (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <Tile label="Práve na webe" value={infra.analytics.active ?? '—'} tone={infra.analytics.active ? 'green' : 'white'} sub="za posledných 5 minút" />
                    <Tile label="Návštevníci" value={(infra.analytics.day?.visitors ?? 0).toLocaleString('sk-SK')} sub="za 24 hodín" />
                    <Tile label="Návštevy" value={(infra.analytics.day?.visits ?? 0).toLocaleString('sk-SK')} sub="za 24 hodín" />
                    <Tile label="Zobrazenia" value={(infra.analytics.day?.pageviews ?? 0).toLocaleString('sk-SK')} sub="za 24 hodín" />
                  </div>
                  <div className="text-xs text-gray-500 mt-1">{infra.analytics.website} · načítané o {clock(infra.analytics.at)}, obnovuje sa raz za minútu.</div>
                </>
              )}
          </Section>
        )}
        {nd.id === 'website' && status && (
          <Section title="Práve teraz">
            <div className={cx('text-xs', status.site.ok ? 'text-gray-300' : 'text-red-300')}>
              {status.site.ok ? `Odpovedá za ${status.site.ms} ms.` : `Neodpovedá${status.site.status ? ` (HTTP ${status.site.status})` : ''}${status.site.error ? `: ${status.site.error}` : ''}.`} Overené o {clock(status.site.at)}.
            </div>
          </Section>
        )}
        {nd.jobs && <Section title="Čo robí samo"><ul className="text-xs text-gray-300 space-y-1 list-disc pl-4">{nd.jobs.map((j) => <li key={j}>{j}</li>)}</ul></Section>}
        <Section title="S kým hovorí"><Rows>{model.infraEdges.filter((e) => e.from === nd.id || e.to === nd.id).map(edgeRow)}</Rows></Section>
      </>
    );
  }

  // ---- a line ----
  if (picked?.type === 'edge') {
    const e = model.infraEdges.find((x) => x.id === picked.id);
    if (!e) return head('Prehľad', 'klikni na krabicu alebo čiaru');
    const g = model.edges.find((x) => x.id === e.id);
    const l = r?.links.find((x) => x.link === e.link);
    const a = model.nodes.find((x) => x.id === e.from), b = model.nodes.find((x) => x.id === e.to);
    return (
      <>
        {head(`${a?.label} → ${b?.label}`, e.kind === 'requests' ? 'požiadavky, merané' : e.kind === 'audio' ? 'zvuk' : 'závislosť, nemeraná', g?.health)}
        <Section title="Čo tadiaľ ide"><p className="text-xs text-gray-300 leading-relaxed">{e.about}</p></Section>
        {l && (
          <>
            <Section title={`Čísla (priemer za ${r!.days < 1.5 ? 'deň' : `${Math.round(r!.days)} dní`})`}>
              <div className="grid grid-cols-2 gap-2">
                <Tile label="Dnes" value={n(l.today)} tone="blue" />
                <Tile label="Priemer za deň" value={n(l.perDay)} />
                <Tile label="Chyby za 24 h" value={l.errors24h} tone={l.errors24h ? 'red' : 'white'} />
                <Tile label="Odozva ⌀ / max" value={l.avgMs == null ? '—' : `${l.avgMs} / ${l.maxMs} ms`} />
              </div>
              <div className={cx('text-xs mt-2', l.quiet ? 'text-red-300' : 'text-gray-400')}>Naposledy {ago(l.last, now)}{l.quiet && ': malo by sa ozývať častejšie'}.</div>
            </Section>
            {l.endpoints.length > 0 && (
              <Section title="Najčastejšie volania za deň">
                {l.endpoints.map((x) => (
                  <div key={x.endpoint} className="flex justify-between gap-3 py-0.5 text-xs font-mono">
                    <span className="text-gray-300 truncate" title={x.endpoint}>{x.endpoint}</span><span className="text-gray-500 tabular-nums flex-shrink-0">{n(x.perDay)}</span>
                  </div>
                ))}
              </Section>
            )}
          </>
        )}
        <Section title="Konce">
          <Rows>{[a, b].filter(Boolean).map((x) => <Row key={x!.id} onClick={() => setPicked({ type: 'node', id: x!.id })} title={x!.label} sub={x!.sub} />)}</Rows>
        </Section>
      </>
    );
  }

  // ---- nothing selected: the story in short ----
  const air = status?.onAir[0]?.rule;
  return (
    <>
      {head('Prehľad', 'klikni na krabicu alebo čiaru')}
      {r && <HealthLine issues={r.issues} />}
      <Section title="Čo sa práve deje">
        <div className="grid grid-cols-2 gap-2">
          <Tile label="Vysielanie" tone={status?.live ? 'red' : 'white'} value={!status ? '…' : status.live ? 'naživo' : 'automat'} sub={status?.live ? `od ${clock(status.live.since)}` : air ? air.ruleName : 'Default'} />
          <Tile label="Poslucháči" tone="blue" value={status ? listeners : '…'} />
          <Tile label="Web tlis.sk" tone={!status ? 'white' : status.site.ok ? 'green' : 'red'} value={!status ? '…' : status.site.ok ? `${status.site.ms} ms` : 'nebeží'} />
          <Tile label="Problémy za hodinu" tone={r?.problems.some((p) => now - p.lastAt < 3_600_000) ? 'red' : 'white'} value={r ? r.problems.filter((p) => now - p.lastAt < 3_600_000).length : '…'} />
        </div>
      </Section>
      <Section title="Kontajnery kurátora">
        <Rows>
          {(r?.containers ?? []).map((c) => (
            <Row key={c.name} onClick={() => setPicked({ type: 'node', id: CONTAINER[c.name]?.node ?? 'web' })} title={containerLabel(c.name)}
              sub={c.ok ? `beží ${uptime(c.startedAt, now)} · ${c.rssMb} MB · CPU ${c.cpuPct} % · ${c.lagMs} ms` : `neodpovedá, naposledy ${ago(c.lastSeen, now)}`} tone={c.ok ? 'green' : 'red'} value={c.ok ? 'beží' : '!'} />
          ))}
        </Rows>
      </Section>
      <Section title="Najaktívnejší používatelia">
        {r?.users.length ? r.users.map((u) => (
          <div key={`${u.user}|${u.link}`} className="flex justify-between gap-3 py-0.5 text-xs">
            <span className="text-gray-200 truncate">{u.user}{u.link === 'agent' && <span className="text-gray-500"> · agent</span>}</span>
            <span className="text-gray-500 tabular-nums flex-shrink-0">{n(u.perDay)} / deň{u.errors > 0 && <span className="text-red-400"> · {u.errors} chýb</span>}</span>
          </div>
        )) : <div className="text-xs text-gray-500">Zatiaľ nikto.</div>}
      </Section>
      <Section title="Ostatné na serveri">
        <div className="text-xs text-gray-400 leading-relaxed">
          {!infra ? '…' : !infra.configured ? 'Mapa ukazuje len služby rádia. Ostatné kontajnery na vs03 sa pridajú, keď kurátor dostane COOLIFY_API_URL a COOLIFY_API_TOKEN (token len na čítanie).'
            : infra.error ? <span className="text-red-300">Coolify: {infra.error}</span> : `Coolify hlási ${infra.resources.length} zdrojov; tie, ktoré mapa nepozná, sú v rade úplne dole.`}
        </div>
      </Section>
    </>
  );
}

// ---------- terminal ----------

const PEER: Record<LinkId, string> = { liquidsoap: 'Liquidsoap', ui: 'Prehliadač', website: 'tlis.sk', agent: 'Agent', icecast: 'Icecast', cms: 'CMS' };
const time = (t: number) => new Date(t).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function Terminal({ height, setHeight, onClose, problems, now }: { height: number; setHeight: (h: number) => void; onClose: () => void; problems: Problem[]; now: number }) {
  const [tab, setTab] = useState<'live' | 'errors'>('live');
  const [log, setLog] = useState<LogEntry[]>([]);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState<Set<LinkId>>(new Set());
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const since = useRef(0);
  const cleared = useRef(0);
  const body = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  // new lines every two seconds; only while this tab is in front and not paused
  useEffect(() => {
    if (tab !== 'live' || paused) return;
    let off = false;
    const load = () => api<{ now: number; entries: LogEntry[] }>(`/api/diag/log?since=${since.current}`).then((x) => {
      if (off || !x.entries.length) return;
      since.current = Math.max(...x.entries.map((e) => e.at)) - 1500; // the two containers' clocks and flushes overlap a little
      setLog((old) => {
        const seen = new Set(old.map((e) => `${e.container}:${e.seq}`));
        return [...old, ...x.entries.filter((e) => e.at > cleared.current && !seen.has(`${e.container}:${e.seq}`))].slice(-800);
      });
    }).catch(() => {});
    load();
    const t = setInterval(load, 2000);
    return () => { off = true; clearInterval(t); };
  }, [tab, paused]);

  const f = q.trim().toLowerCase();
  const lines = log.filter((e) => !hidden.has(e.link) && (!f || `${e.request} ${e.user} ${e.status} ${PEER[e.link]}`.toLowerCase().includes(f)));
  // follow the newest line unless the user scrolled up to read
  useEffect(() => { if (stick.current && body.current) body.current.scrollTop = body.current.scrollHeight; }, [lines.length, tab]);

  const resize = (e: React.PointerEvent) => {
    const y0 = e.clientY, h0 = height;
    const move = (m: PointerEvent) => setHeight(Math.max(120, Math.min(window.innerHeight - 200, h0 + y0 - m.clientY)));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const toggle = (l: LinkId) => { const s = new Set(hidden); if (s.has(l)) s.delete(l); else s.add(l); setHidden(s); };
  const recent = problems.filter((p) => now - p.lastAt < 3_600_000).length;
  const tabBtn = (id: 'live' | 'errors', label: React.ReactNode) => (
    <button onClick={() => setTab(id)} className={cx('px-3 h-full text-[11px] uppercase tracking-wide border-b', tab === id ? 'text-white border-red-500' : 'text-gray-500 border-transparent hover:text-gray-300')}>{label}</button>
  );

  return (
    <div className="flex-shrink-0 flex flex-col bg-[#0b0f17] border-t border-gray-700" style={{ height }}>
      <div onPointerDown={resize} className="h-1 -mt-0.5 cursor-row-resize hover:bg-red-500/60 flex-shrink-0" title="Ťahaj a zmeň výšku" />
      <div className="flex items-center gap-2 h-8 px-1 border-b border-gray-800 flex-shrink-0">
        {tabBtn('live', 'Naživo')}
        {tabBtn('errors', <>Chyby{problems.length > 0 && <span className={cx('ml-1.5', recent ? 'text-red-400' : 'text-gray-600')}>{problems.length}</span>}</>)}
        <span className="flex-1" />
        {tab === 'live' && (
          <>
            {(Object.keys(PEER) as LinkId[]).map((l) => (
              <button key={l} onClick={() => toggle(l)} title="Ukázať / skryť" className={cx('px-1.5 py-0.5 rounded text-[11px] hidden lg:block', hidden.has(l) ? 'text-gray-600 line-through' : 'text-gray-300 bg-gray-800')}>{PEER[l]}</button>
            ))}
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="filter…" className="w-32 bg-gray-900 border border-gray-700 rounded px-2 py-0.5 text-[11px] text-white placeholder-gray-600 focus:outline-none focus:border-red-500" />
            <button onClick={() => setPaused(!paused)} title={paused ? 'Pokračovať' : 'Pozastaviť'} className="w-7 h-7 text-xs text-gray-400 hover:text-white"><FontAwesomeIcon icon={paused ? faPlay : faPause} /></button>
            <button onClick={() => { cleared.current = Date.now(); setLog([]); }} title="Vyčistiť" className="w-7 h-7 text-xs text-gray-400 hover:text-white"><FontAwesomeIcon icon={faTrash} /></button>
          </>
        )}
        <button onClick={onClose} title="Zavrieť terminál" className="w-7 h-7 text-xs text-gray-400 hover:text-white"><FontAwesomeIcon icon={faXmark} /></button>
      </div>

      <div ref={body} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}
        className="flex-1 min-h-0 overflow-auto font-mono text-[11.5px] leading-[1.55] px-3 py-1.5">
        {tab === 'live' ? (
          lines.length ? lines.map((e) => {
            const bad = e.status === 0 || e.status >= 500 || (e.link === 'liquidsoap' && e.status >= 400);
            return (
              <div key={`${e.container}:${e.seq}`} className={cx('flex gap-3 whitespace-nowrap', bad && 'text-red-300')}>
                <span className="text-gray-600">{time(e.at)}</span>
                <span className="text-gray-500 w-[104px] flex-shrink-0 truncate">{containerLabel(e.container)}</span>
                <span className={cx('w-[92px] flex-shrink-0', e.out ? 'text-amber-400/90' : 'text-blue-400/90')}>{e.out ? '→' : '←'} {PEER[e.link]}</span>
                <span className={cx('flex-1 min-w-0 truncate', bad ? '' : 'text-gray-200')} title={e.request}>{e.request}</span>
                <span className={cx('w-8 text-right', bad ? 'text-red-400' : e.status >= 400 ? 'text-yellow-400' : 'text-green-400')}>{e.status || 'ERR'}</span>
                <span className="w-14 text-right text-gray-500">{e.ms} ms</span>
                <span className="w-28 text-gray-500 truncate hidden md:block">{e.user}</span>
              </div>
            );
          }) : <div className="text-gray-600">{paused ? 'Pozastavené.' : log.length ? 'Filtru nič nevyhovuje.' : 'Čakám na požiadavky… (log je len v pamäti kontajnerov, po reštarte začína odznova)'}</div>
        ) : (
          problems.length ? problems.map((p) => (
            <div key={p.id}>
              <button onClick={() => setOpen(open === p.id ? null : p.id)} className="flex gap-3 w-full text-left whitespace-nowrap hover:bg-white/5">
                <span className={now - p.lastAt < 3_600_000 ? 'text-red-400' : 'text-gray-600'}>{new Date(p.lastAt).toLocaleString('sk-SK', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                <span className="text-gray-500 w-[104px] flex-shrink-0 truncate">{containerLabel(p.container)}</span>
                <span className="w-[92px] flex-shrink-0 text-amber-400/90">{PEER[p.link as LinkId] ?? p.link}</span>
                <span className="flex-1 min-w-0 truncate text-red-200" title={p.message}>{p.message}</span>
                <span className="text-gray-500">{p.count}×</span>
              </button>
              {open === p.id && (
                <pre className="whitespace-pre-wrap break-all text-gray-400 border-l border-gray-700 pl-3 ml-1 my-1">
                  {`prvýkrát ${new Date(p.firstAt).toLocaleString('sk-SK')} · naposledy ${new Date(p.lastAt).toLocaleString('sk-SK')}\n${p.detail ?? 'Bez ďalších detailov.'}`}
                </pre>
              )}
            </div>
          )) : <div className="text-gray-600">Žiadne chyby za posledných 30 dní.</div>
        )}
      </div>
    </div>
  );
}
