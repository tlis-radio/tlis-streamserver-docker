'use client';
// Moje relácie (the moderator's home): the shows the logged-in person is cast in, and how they are doing.
import { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, Cover, DataTable, Empty, Loading, PageBar, Stat, Stats, TitleCell, chart, type Column } from '../kit';
import { useNav } from '../nav';
import { asset, thumb } from './client';
import { LISTEN_RULE, PeriodPills, day, pct, service, showStats, useBulk, watchTime, type ShowStat } from './data';
import { useDashboardPeriod } from './period';
import type { Episode } from './types';

type Member = { id: number; Name: string; Role: string; Picture?: string; Cast: { id: number; Name: string; Slug: string } | null };
type EpRow = { episode: Episode; show: ShowStat; starts: number; listens: number };

export default function MyView() {
  const nav = useNav();
  const [period, setPeriod] = useDashboardPeriod();
  const { data, progress, message } = useBulk();
  // null = still looking, false = this login has no member / cast in the CMS
  const [member, setMember] = useState<Member | false | null>(null);
  useEffect(() => { service.getMemberForUser(nav.me.id).then((m) => setMember(m ?? false)); }, [nav.me.id]);

  const castId = member ? member.Cast?.id : undefined;
  const mine = useMemo(() => {
    if (!data || castId == null) return [];
    return showStats(data, period)
      .filter((s) => (s.show.Cast ?? []).some((c) => (c.Cast_id?.id ?? (c.Cast_id as unknown as number)) === castId))
      .sort((a, b) => (b.lastDate ?? '').localeCompare(a.lastDate ?? ''));
  }, [data, castId, period]);

  const listenCounts = useMemo(() => (data ? service.getQualifiedListenCounts(data, period) : new Map<string, number>()), [data, period]);
  // spustenie = someone pressed play; vypočutie = they stayed (metrics.ts)
  const starts = useMemo(() => {
    const m = new Map<string, number>();
    if (!data) return m;
    const from = service.getCutoffDate(period);
    for (const s of [...data.listeningSessions, ...data.listeningSessionsStream]) {
      if (from && new Date(s.date_created) < from) continue;
      m.set(String(s.episode_id), (m.get(String(s.episode_id)) ?? 0) + 1);
    }
    return m;
  }, [data, period]);
  const episodes: EpRow[] = useMemo(() => mine.flatMap((s) => s.episodes.map((episode) => ({ episode, show: s, starts: starts.get(String(episode.id)) ?? 0, listens: listenCounts.get(String(episode.id)) ?? 0 }))), [mine, listenCounts, starts]);

  // plays of my episodes over time, archive and live apart
  const activity = useMemo(() => {
    if (!data || !mine.length) return [];
    const ids = new Set(episodes.map((e) => String(e.episode.id)));
    const cutoff = service.getCutoffDate(period);
    const key = (d: Date) => d.toISOString().slice(0, period === '7d' || period === '1m' ? 10 : 7);
    const buckets = new Map<string, { time: string; archive: number; live: number }>();
    const add = (list: { episode_id: string; date_created: string }[], k: 'archive' | 'live') => list.forEach((s) => {
      if (!ids.has(String(s.episode_id))) return;
      const d = new Date(s.date_created);
      if (cutoff && d < cutoff) return;
      const t = key(d);
      const b = buckets.get(t) ?? { time: t, archive: 0, live: 0 };
      b[k]++;
      buckets.set(t, b);
    });
    add(data.listeningSessions, 'archive');
    add(data.listeningSessionsStream, 'live');
    return [...buckets.values()].sort((a, b) => a.time.localeCompare(b.time));
  }, [data, mine, episodes, period]);

  const cutoff = service.getCutoffDate(period);
  const sum = (f: (s: ShowStat) => number) => mine.reduce((n, s) => n + f(s), 0);
  const name = (member && member.Name) || nav.me.name;

  const showCols: Column<ShowStat>[] = [
    { key: 'show', head: 'Relácia', main: true, sort: (a, b) => a.show.Title.localeCompare(b.show.Title), cell: (s) => <TitleCell lead={<Cover src={thumb(s.show.Cover)} />} title={s.show.Title} sub={`${s.episodes.length} epizód · posledná ${day(s.lastDate)}`} /> },
    { key: 'starts', head: 'Spustenia', num: true, sort: (a, b) => a.archiveSessions + a.liveSessions - b.archiveSessions - b.liveSessions, cell: (s) => s.archiveSessions + s.liveSessions },
    { key: 'listens', head: 'Vypočutia', num: true, sort: (a, b) => a.listens - b.listens, title: LISTEN_RULE, cell: (s) => <span className="font-semibold text-blue-400">{s.listens}</span> },
    { key: 'listeners', head: 'Poslucháči', num: true, sort: (a, b) => a.listeners - b.listeners, cell: (s) => s.listeners },
    { key: 'ret', head: 'Udržanie', num: true, hide: 'md', sort: (a, b) => (a.retention ?? -1) - (b.retention ?? -1), title: 'Priemerne koľko z epizódy si poslucháč z archívu vypočuje', cell: (s) => pct(s.retention) },
    { key: 'time', head: 'Čas počúvania', num: true, hide: 'lg', sort: (a, b) => a.watchSeconds - b.watchSeconds, cell: (s) => watchTime(s.watchSeconds) },
  ];
  const epCols: Column<EpRow>[] = [
    { key: 'ep', head: 'Epizóda', main: true, cell: (e) => <TitleCell lead={<Cover src={thumb(e.episode.Cover)} size="xs" />} title={e.episode.Title} sub={`${e.show.show.Title} · ${day(e.episode.Date)}`} /> },
    { key: 'date', head: 'Dátum', num: true, hide: 'md', sort: (a, b) => (a.episode.Date ?? '').localeCompare(b.episode.Date ?? ''), cell: (e) => <span className="text-gray-400">{day(e.episode.Date)}</span> },
    { key: 'starts', head: 'Spustenia', num: true, sort: (a, b) => a.starts - b.starts, cell: (e) => e.starts },
    { key: 'listens', head: 'Vypočutia', num: true, sort: (a, b) => a.listens - b.listens, title: LISTEN_RULE, cell: (e) => <span className="font-semibold text-blue-400">{e.listens}</span> },
  ];

  return (
    <>
      <PageBar title="Moje relácie"><PeriodPills value={period} onChange={setPeriod} /></PageBar>

      <div className="card flex items-center gap-3 mb-3">
        <Cover src={member ? asset(member.Picture) : null} alt={name} size="sm" round />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-white truncate">{name}</div>
          <div className="text-xs text-gray-400 truncate">{(member && member.Role) || nav.me.roleName || '—'}</div>
        </div>
        <button className="btn" onClick={() => nav.go({ view: 'shows' })}>Všetky relácie</button>
        <button className="btn" onClick={() => nav.go({ view: 'stats' })}>Štatistiky celého rádia</button>
      </div>

      {!data || member === null ? <Loading text={message} progress={progress} /> : !mine.length ? (
        <Card>
          <Empty>
            {castId == null
              ? 'Tvoje prihlásenie nie je v CMS prepojené s členom, ktorý má Cast, takže neviem, ktoré relácie sú tvoje.'
              : 'V CMS nie si v obsadení žiadnej relácie.'}
          </Empty>
        </Card>
      ) : (
        <>
          <Stats>
            <Stat label="Spustenia" value={sum((s) => s.archiveSessions + s.liveSessions)} sub={`${mine.length} relácií`} />
            <Stat label="Epizódy v období" value={episodes.filter((e) => e.episode.Date && (!cutoff || new Date(e.episode.Date) >= cutoff)).length} sub={`${episodes.length} spolu`} />
            <Stat label="Vypočutia" tone="blue" value={sum((s) => s.listens)} sub="archív + naživo" />
            <Stat label="Čas počúvania" tone="orange" value={watchTime(sum((s) => s.watchSeconds))} />
          </Stats>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 mb-3 items-start">
            <Card flush title="Relácie">
              <DataTable rows={mine} columns={showCols} rowKey={(s) => s.show.id} onRow={(s) => nav.go({ view: 'show', slug: s.show.Slug })} />
            </Card>
            <Card flush title="Epizódy">
              <DataTable rows={episodes} columns={epCols} rowKey={(e) => e.episode.id} pageSize={8} defaultSort={{ key: 'date', desc: true }}
                onRow={(e) => nav.go({ view: 'episode', slug: e.show.show.Slug, id: String(e.episode.id) })} />
            </Card>
          </div>

          <Card title="Spustenia v čase">
            {activity.length > 1 ? (
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={activity}>
                  <CartesianGrid {...chart.grid} />
                  <XAxis dataKey="time" {...chart.axis} />
                  <YAxis {...chart.axis} allowDecimals={false} width={32} />
                  <Tooltip {...chart.tooltip} />
                  <Line type="monotone" dataKey="archive" stroke={chart.color.amber} name="Spustenia · archív" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="live" stroke={chart.color.red} name="Spustenia · naživo" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            ) : <Empty>Pre zvolené obdobie nie sú dáta.</Empty>}
          </Card>
        </>
      )}
    </>
  );
}
