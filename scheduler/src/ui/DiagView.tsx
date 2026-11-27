'use client';
// Nastavenia › Diagnostika: is everything running, who talks to whom and how much, and only the problems.
import { Fragment, useEffect, useState } from 'react';
import { api } from './api';

type Container = { name: string; ok: boolean; startedAt: number | null; lastSeen: number | null; rssMb: number | null; cpuPct: number | null; lagMs: number | null };
type LinkRow = {
  link: string; from: string; to: string; perDay: number; today: number; errors24h: number; avgMs: number | null; maxMs: number | null;
  last: number | null; quiet: boolean; endpoints: { endpoint: string; perDay: number }[];
};
type UserRow = { user: string; link: string; requests: number; perDay: number; errors: number };
type Problem = { id: number; container: string; link: string; message: string; detail: string | null; count: number; firstAt: number; lastAt: number };
type Report = { now: number; days: number; issues: string[]; containers: Container[]; links: LinkRow[]; users: UserRow[]; problems: Problem[] };

const num = new Intl.NumberFormat('sk-SK', { notation: 'compact', maximumFractionDigits: 1 });
const n = (v: number) => num.format(v);
const period = (days: number) => (days < 1.5 ? 'za posledný deň' : `za posledných ${Math.round(days)} dní`);

function ago(t: number | null, now: number) {
  if (!t) return '—';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return `pred ${s} s`;
  if (s < 3600) return `pred ${Math.round(s / 60)} min`;
  if (s < 86400) return `pred ${Math.round(s / 3600)} h`;
  return new Date(t).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function uptime(t: number | null, now: number) {
  if (!t) return '—';
  const m = Math.round((now - t) / 60000);
  return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
}

const ROLE: Record<string, string> = { playout: 'odpovedá Liquidsoapu', web: 'UI, API, poslucháči', all: 'všetko v jednom' };
const LINK_LABEL: Record<string, string> = { ui: 'prehliadač', agent: 'agent', website: 'web', liquidsoap: 'liquidsoap', icecast: 'icecast', cms: 'cms' };

export default function DiagView() {
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    const load = () => api<Report>('/api/diag').then((x) => { setR(x); setErr(''); }).catch((e) => setErr(e.message));
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, []);

  if (err && !r) return <div className="rounded-md bg-red-900/50 p-3 text-sm text-red-200">{err}</div>;
  if (!r) return <div className="empty">Načítavam diagnostiku…</div>;
  const now = r.now;

  return (
    <div className="space-y-4">
      {/* 1. one line: fine, or what is wrong right now */}
      {r.issues.length === 0 ? (
        <div className="rounded-lg bg-green-900/30 border border-green-800/60 px-4 py-3 text-sm text-green-300">
          ● Všetko beží. Žiadny problém za poslednú hodinu.
        </div>
      ) : (
        <div className="rounded-lg bg-red-900/30 border border-red-800/60 px-4 py-3 text-sm text-red-200 space-y-1">
          {r.issues.map((x, i) => <div key={i}>● {x}</div>)}
        </div>
      )}

      {/* 2. containers */}
      <div className="grid gap-3 sm:grid-cols-2">
        {r.containers.map((c) => (
          <div key={c.name} className="card py-3">
            <div className="flex items-center gap-2">
              <span className={`h-2 w-2 rounded-full ${c.ok ? 'bg-green-400' : 'bg-red-500'}`} />
              <span className="text-sm font-semibold text-white">{c.name}</span>
              <span className="text-xs text-gray-500">{ROLE[c.name] ?? ''}</span>
            </div>
            <div className="mt-1 text-xs text-gray-400 tabular-nums">
              {c.ok
                ? <>beží {uptime(c.startedAt, now)} · {c.rssMb} MB · CPU {c.cpuPct} % · <span className={c.lagMs! > 200 ? 'text-red-400' : ''}>oneskorenie {c.lagMs} ms</span></>
                : <span className="text-red-400">neodpovedá{c.lastSeen ? ` (naposledy ${ago(c.lastSeen, now)})` : ''}</span>}
            </div>
          </div>
        ))}
      </div>

      {/* 3. who talks to whom */}
      <div className="card overflow-x-auto">
        <h2 className="card-title">Spojenia</h2>
        <div className="card-hint">Priemer {period(r.days)}. Červené = chyby za 24 h alebo spojenie, ktoré stíchlo.</div>
        <table className="table">
          <thead>
            <tr><th>Spojenie</th><th className="text-right">⌀ za deň</th><th className="text-right">dnes</th><th className="text-right">chyby 24 h</th><th className="text-right">⌀ / max odozva</th><th className="text-right">naposledy</th></tr>
          </thead>
          <tbody>
            {r.links.map((l) => (
              <tr key={l.link}>
                <td>
                  <div className={l.quiet ? 'text-red-400' : 'text-white'}>{l.from} → {l.to}</div>
                  {l.endpoints.length > 0 && (
                    <div className="text-[11px] text-gray-500 truncate max-w-md">{l.endpoints.map((e) => `${e.endpoint.replace(/^GET /, '')} ${n(e.perDay)}`).join(' · ')}</div>
                  )}
                </td>
                <td className="text-right tabular-nums">{l.perDay ? n(l.perDay) : <span className="text-gray-600">—</span>}</td>
                <td className="text-right tabular-nums">{l.today ? n(l.today) : <span className="text-gray-600">—</span>}</td>
                <td className={`text-right tabular-nums ${l.errors24h ? 'text-red-400 font-semibold' : 'text-gray-600'}`}>{l.errors24h || '0'}</td>
                <td className="text-right tabular-nums text-gray-400">{l.avgMs == null ? '—' : `${l.avgMs} / ${l.maxMs} ms`}</td>
                <td className={`text-right tabular-nums ${l.quiet ? 'text-red-400' : 'text-gray-400'}`}>{ago(l.last, now)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 4. who uses it most */}
      <div className="card overflow-x-auto">
        <h2 className="card-title">Najaktívnejší používatelia</h2>
        <div className="card-hint">Požiadavky na web {period(r.days)} (prihlásení cez CMS alebo API kľúčom).</div>
        {r.users.length ? (
          <table className="table">
            <thead><tr><th>Používateľ</th><th>Cez</th><th className="text-right">⌀ za deň</th><th className="text-right">spolu</th><th className="text-right">chyby</th></tr></thead>
            <tbody>
              {r.users.map((u) => (
                <tr key={u.user}>
                  <td className="text-white">{u.user}</td>
                  <td className="text-xs text-gray-400">{LINK_LABEL[u.link] ?? u.link}</td>
                  <td className="text-right tabular-nums">{n(u.perDay)}</td>
                  <td className="text-right tabular-nums text-gray-400">{n(u.requests)}</td>
                  <td className={`text-right tabular-nums ${u.errors ? 'text-red-400' : 'text-gray-600'}`}>{u.errors}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <div className="empty">Zatiaľ nikto.</div>}
      </div>

      {/* 5. only the problems */}
      <div className="card overflow-x-auto">
        <h2 className="card-title">Problémy</h2>
        <div className="card-hint">Len zlyhania, najnovšie hore (30 dní). Opakujúci sa problém je jeden riadok s počtom. Klik ukáže detail.</div>
        {r.problems.length ? (
          <table className="table">
            <thead><tr><th>Naposledy</th><th>Kde</th><th>Čo</th><th className="text-right">Koľkokrát</th></tr></thead>
            <tbody>
              {r.problems.map((p) => (
                <Fragment key={p.id}>
                  <tr className="cursor-pointer" onClick={() => setOpen(open === p.id ? null : p.id)}>
                    <td className={`whitespace-nowrap tabular-nums ${now - p.lastAt < 3_600_000 ? 'text-red-400' : 'text-gray-400'}`}>{ago(p.lastAt, now)}</td>
                    <td className="whitespace-nowrap"><span className="badge">{p.container}</span> <span className="badge">{LINK_LABEL[p.link] ?? p.link}</span></td>
                    <td className="text-gray-200 break-all">{p.message}</td>
                    <td className="text-right tabular-nums text-gray-400 whitespace-nowrap">{p.count}× {p.count > 1 && <span className="text-[11px] text-gray-500">od {ago(p.firstAt, now)}</span>}</td>
                  </tr>
                  {open === p.id && (
                    <tr>
                      <td colSpan={4} className="bg-gray-900/60">
                        <div className="text-[11px] text-gray-400 mb-1">
                          Prvýkrát {new Date(p.firstAt).toLocaleString('sk-SK')} · naposledy {new Date(p.lastAt).toLocaleString('sk-SK')}
                        </div>
                        <pre className="text-[11px] text-gray-300 whitespace-pre-wrap break-all max-h-64 overflow-auto">{p.detail ?? 'Bez ďalších detailov.'}</pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        ) : <div className="empty">Žiadne problémy za posledných 30 dní.</div>}
      </div>
    </div>
  );
}
