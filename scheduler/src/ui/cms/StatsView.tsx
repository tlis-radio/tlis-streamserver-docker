'use client';
// Štatistiky (the PR home): the whole radio. What is listened to, which shows hold their listeners, who makes them.
// This is the old tlis.sk/dashboard home, plus a table of every show to compare them.
import { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Segmented } from '../controls';
import { Card, Cover, DataTable, Empty, Loading, PageBar, Row, Rows, Stat, Stats, TitleCell, chart, type Column } from '../kit';
import { useNav } from '../nav';
import { asset, thumb } from './client';
import { LISTEN_RULE, PeriodPills, day, pct, service, showStats, useBulk, useShares, watchTime, type ShowStat } from './data';
import { estimateEpisodeDurationSeconds, lastActivityAt } from './metrics';
import { useDashboardPeriod, type TimeFilter } from './period';
import type { Episode } from './types';

// Bucket granularity scales with the period, so the graph never plots years as single days.
function bucketKey(date: Date, period: TimeFilter) {
  if (period === '7d' || period === '1m') return date.toISOString().slice(0, 10);
  if (period === '3m' || period === '6m') {
    const d = new Date(date), wd = d.getDay();
    d.setDate(d.getDate() + (wd === 0 ? -6 : 1) - wd);
    return d.toISOString().slice(0, 10);
  }
  return date.toISOString().slice(0, 7);
}

export default function StatsView() {
  const nav = useNav();
  const [period, setPeriod] = useDashboardPeriod();
  const [source, setSource] = useState<'archive' | 'live'>('archive');
  const [picked, setPicked] = useState<number | null>(null);
  const { data, progress, message } = useBulk();
  const shares = useShares();
  const [pictures, setPictures] = useState(new Map<number, string>());
  useEffect(() => {
    service.getAllMembers().then((list) => setPictures(new Map(list.filter((m) => m.Cast != null && m.Picture).map((m) => [m.Cast as number, m.Picture as string]))));
  }, []);

  const stats = useMemo(() => (data ? showStats(data, period) : []), [data, period]);
  const listenCounts = useMemo(() => (data ? service.getQualifiedListenCounts(data, period) : new Map<string, number>()), [data, period]);
  const showOf = useMemo(() => new Map(stats.flatMap((s) => s.episodes.map((e) => [String(e.id), s.show] as const))), [stats]);

  // headline numbers, against the same length of time just before
  const head = useMemo(() => {
    if (!data) return null;
    const now = Date.now(), start = service.getCutoffDate(period)?.getTime() ?? null;
    const prev = start ? start - (now - start) : null;
    const within = (d: string, from: number | null, to: number | null) => { const t = new Date(d).getTime(); return (!from || t >= from) && (!to || t < to); };
    const delta = (cur: number, before: number) => (start && before ? ((cur - before) / before) * 100 : null);
    const sessions = [...data.listeningSessions, ...data.listeningSessionsStream];
    const count = (from: number | null, to: number | null) => ({
      episodes: data.episodes.filter((e) => within(e.Date, from, to)).length,
      listeners: new Set(sessions.filter((s) => within(s.date_created, from, to)).map((s) => s.session_id)).size,
      shares: (shares ?? []).filter((s) => within(s.date_created, from, to)).length,
    });
    const cur = count(start, null), before = start ? count(prev, start) : { episodes: 0, listeners: 0, shares: 0 };
    return {
      ...cur, listens: [...listenCounts.values()].reduce((a, b) => a + b, 0),
      dEpisodes: delta(cur.episodes, before.episodes), dListeners: delta(cur.listeners, before.listeners), dShares: delta(cur.shares, before.shares),
    };
  }, [data, shares, period, listenCounts]);

  const activity = useMemo(() => {
    if (!data) return [];
    const cutoff = service.getCutoffDate(period);
    const buckets = new Map<string, { time: string; archive: number; live: number }>();
    const add = (list: { date_created: string }[], k: 'archive' | 'live') => list.forEach((s) => {
      const d = new Date(s.date_created);
      if (cutoff && d < cutoff) return;
      const t = bucketKey(d, period);
      const b = buckets.get(t) ?? { time: t, archive: 0, live: 0 };
      b[k]++;
      buckets.set(t, b);
    });
    add(data.listeningSessions, 'archive');
    add(data.listeningSessionsStream, 'live');
    return [...buckets.values()].sort((a, b) => a.time.localeCompare(b.time));
  }, [data, period]);

  // top ten by how much of an episode people stay for; few sessions weigh less (avg × n / (n + 5))
  const top = useMemo(() => {
    const of = (s: ShowStat) => (source === 'archive' ? { r: s.retention, n: s.archiveSessions } : { r: s.liveRetention, n: s.liveSessions });
    return stats.filter((s) => of(s).n > 0).map((s) => ({ s, ...of(s) })).sort((a, b) => b.r! * (b.n / (b.n + 5)) - a.r! * (a.n / (a.n + 5))).slice(0, 10);
  }, [stats, source]);
  const pickedId = top.some((t) => t.s.show.id === picked) ? picked : top[0]?.s.show.id ?? null;
  const curve = useMemo(() => {
    const s = stats.find((x) => x.show.id === pickedId);
    if (!data || !s) return [];
    const ids = new Set(s.episodes.map((e) => String(e.id)));
    return source === 'archive'
      ? service.calculateRetentionData(data.listeningSessions.filter((x) => ids.has(String(x.episode_id))), 3600)
      : service.calculateStreamRetentionData(data.listeningSessionsStream.filter((x) => ids.has(String(x.episode_id))), 3600);
  }, [data, stats, pickedId, source]);

  const aired = useMemo(() => { const now = Date.now(); return (data?.episodes ?? []).filter((e) => !e.Date || new Date(e.Date).getTime() <= now); }, [data]);
  const trending = useMemo(() => aired.map((e) => ({ e, n: listenCounts.get(String(e.id)) ?? 0 })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 6), [aired, listenCounts]);
  const recent = useMemo(() => [...aired].sort((a, b) => new Date(b.Date).getTime() - new Date(a.Date).getTime()).slice(0, 6), [aired]);

  // creators (cast) by how long people listened to their shows
  const creators = useMemo(() => {
    if (!data) return [];
    const cast = new Map<number, { name: string; ids: Set<string> }>();
    stats.forEach((s) => (s.show.Cast ?? []).forEach((c) => {
      const id = c.Cast_id?.id, name = c.Cast_id?.Name;
      if (!id || !name) return;
      const x = cast.get(id) ?? { name, ids: new Set<string>() };
      s.episodes.forEach((e) => x.ids.add(String(e.id)));
      cast.set(id, x);
    }));
    const cutoff = service.getCutoffDate(period);
    const length = new Map(data.episodes.map((e) => [String(e.id), estimateEpisodeDurationSeconds(e) || 3600]));
    const secByEpisode = new Map<string, number>();
    [...data.listeningSessions, ...data.listeningSessionsStream].forEach((s) => {
      if (cutoff && lastActivityAt(s) < cutoff) return;
      const k = String(s.episode_id);
      secByEpisode.set(k, (secByEpisode.get(k) ?? 0) + service.calculateListeningDuration(s.segments || [], length.get(k) ?? 3600).duration);
    });
    return [...cast.entries()].map(([id, c]) => ({
      id, name: c.name, episodes: c.ids.size, picture: pictures.get(id),
      listens: [...c.ids].reduce((n, e) => n + (listenCounts.get(e) ?? 0), 0),
      sec: [...c.ids].reduce((n, e) => n + (secByEpisode.get(e) ?? 0), 0),
    })).filter((c) => c.sec > 0).sort((a, b) => b.sec - a.sec).slice(0, 6);
  }, [data, stats, pictures, period, listenCounts]);

  const openEpisode = (e: Episode) => { const show = showOf.get(String(e.id)); if (show) nav.go({ view: 'episode', slug: show.Slug, id: String(e.id) }); };
  const cols: Column<ShowStat>[] = [
    { key: 'show', head: 'Relácia', main: true, sort: (a, b) => a.show.Title.localeCompare(b.show.Title), cell: (s) => <TitleCell lead={<Cover src={thumb(s.show.Cover)} size="xs" />} title={s.show.Title} sub={(s.show.Cast ?? []).map((c) => c.Cast_id?.Name).filter(Boolean).join(', ')} /> },
    { key: 'episodes', head: 'Epizódy', num: true, hide: 'md', sort: (a, b) => a.episodes.length - b.episodes.length, cell: (s) => s.episodes.length },
    { key: 'listens', head: 'Vypočutia', num: true, sort: (a, b) => a.listens - b.listens, title: LISTEN_RULE, cell: (s) => <span className="font-semibold text-blue-400">{s.listens}</span> },
    { key: 'per', head: 'Na epizódu', num: true, hide: 'lg', sort: (a, b) => a.listens / (a.episodes.length || 1) - b.listens / (b.episodes.length || 1), title: 'Vypočutia na jednu epizódu', cell: (s) => (s.episodes.length ? (s.listens / s.episodes.length).toFixed(1) : '—') },
    { key: 'listeners', head: 'Poslucháči', num: true, sort: (a, b) => a.listeners - b.listeners, cell: (s) => s.listeners },
    { key: 'ret', head: 'Udržanie archív', num: true, hide: 'md', sort: (a, b) => (a.retention ?? -1) - (b.retention ?? -1), cell: (s) => pct(s.retention) },
    { key: 'live', head: 'Udržanie naživo', num: true, hide: 'lg', sort: (a, b) => (a.liveRetention ?? -1) - (b.liveRetention ?? -1), cell: (s) => pct(s.liveRetention) },
    { key: 'time', head: 'Čas počúvania', num: true, hide: 'md', sort: (a, b) => a.watchSeconds - b.watchSeconds, cell: (s) => watchTime(s.watchSeconds) },
    { key: 'last', head: 'Posledná epizóda', num: true, hide: 'lg', sort: (a, b) => (a.lastDate ?? '').localeCompare(b.lastDate ?? ''), cell: (s) => <span className="text-gray-400">{day(s.lastDate)}</span> },
  ];

  return (
    <>
      <PageBar title="Štatistiky"><PeriodPills value={period} onChange={setPeriod} /></PageBar>
      {!data ? <Loading text={message} progress={progress} /> : (
        <>
          <Stats>
            <Stat label="Nové epizódy" value={head?.episodes ?? '…'} delta={head?.dEpisodes} onClick={() => nav.go({ view: 'shows' })} />
            <Stat label="Vypočutia" tone="blue" value={head?.listens ?? '…'} sub="archív + naživo" />
            <Stat label="Poslucháči" tone="purple" value={head?.listeners ?? '…'} delta={head?.dListeners} onClick={() => nav.go({ view: 'audience' })} />
            <Stat label="Zdieľania" tone="orange" value={shares ? head?.shares ?? 0 : '…'} delta={head?.dShares} onClick={() => nav.go({ view: 'shares' })} />
          </Stats>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 mb-3 items-start">
            <Card title="Aktivita poslucháčov" hint="Spustenia epizód v čase: z archívu a naživo.">
              {activity.length > 1 ? (
                <ResponsiveContainer width="100%" height={232}>
                  <LineChart data={activity}>
                    <CartesianGrid {...chart.grid} />
                    <XAxis dataKey="time" {...chart.axis} />
                    <YAxis {...chart.axis} allowDecimals={false} width={32} />
                    <Tooltip {...chart.tooltip} />
                    <Line type="monotone" dataKey="archive" stroke={chart.color.amber} name="Archív" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="live" stroke={chart.color.red} name="Naživo" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              ) : <Empty>Pre zvolené obdobie nie sú dáta.</Empty>}
            </Card>

            <Card title="Top relácie podľa udržania" hint="Koľko z epizódy si poslucháč priemerne vypočuje. Klik ukáže krivku."
              actions={<Segmented value={source} onChange={setSource} options={[{ value: 'archive', label: 'Archív' }, { value: 'live', label: 'Naživo' }]} />}>
              {top.length ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1.5 max-h-[232px] overflow-y-auto pr-1">
                    {top.map(({ s, r, n }) => (
                      <Row key={s.show.id} active={s.show.id === pickedId} onClick={() => setPicked(s.show.id)} lead={<Cover src={thumb(s.show.Cover)} size="xs" />}
                        title={s.show.Title} sub={`${n} spustení · ${s.listeners} poslucháčov`} value={pct(r)} />
                    ))}
                  </div>
                  <ResponsiveContainer width="100%" height={232}>
                    <LineChart data={curve}>
                      <CartesianGrid {...chart.grid} />
                      <XAxis dataKey="time" {...chart.axis} minTickGap={40} />
                      <YAxis {...chart.axis} domain={[0, 100]} width={32} />
                      <Tooltip {...chart.tooltip} formatter={(v) => [`${v} %`, 'Udržanie']} />
                      <Line type="monotone" dataKey="retention" stroke={source === 'archive' ? chart.color.amber : chart.color.red} strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : <Empty>Žiadne dáta pre toto obdobie.</Empty>}
            </Card>
          </div>

          <Card flush className="mb-3" title="Všetky relácie" hint="Zoraď kliknutím na hlavičku stĺpca. Klik na riadok otvorí reláciu.">
            <DataTable rows={stats.filter((s) => s.episodes.length > 0)} columns={cols} rowKey={(s) => s.show.id} pageSize={15} defaultSort={{ key: 'listens', desc: true }}
              onRow={(s) => nav.go({ view: 'show', slug: s.show.Slug })} />
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 items-start">
            <Card title="Trendy epizódy" hint="Najviac vypočutí vo zvolenom období.">
              {trending.length ? <Rows>{trending.map(({ e, n }, i) => (
                <Row key={e.id} rank={i + 1} onClick={() => openEpisode(e)} lead={<Cover src={thumb(e.Cover)} size="xs" />} title={e.Title} sub={`${day(e.Date)} · ${showOf.get(String(e.id))?.Title ?? ''}`} value={n} tone="blue" />
              ))}</Rows> : <Empty />}
            </Card>
            <Card title="Posledné epizódy" hint="Naposledy odvysielané a ich vypočutia.">
              {recent.length ? <Rows>{recent.map((e) => (
                <Row key={e.id} onClick={() => openEpisode(e)} lead={<Cover src={thumb(e.Cover)} size="xs" />} title={e.Title} sub={`${day(e.Date)} · ${showOf.get(String(e.id))?.Title ?? ''}`} value={listenCounts.get(String(e.id)) ?? 0} tone="blue" />
              ))}</Rows> : <Empty />}
            </Card>
            <Card title="Tvorcovia" hint="Podľa času, ktorý ľudia strávili počúvaním ich relácií.">
              {creators.length ? <Rows>{creators.map((c, i) => (
                <Row key={c.id} rank={i + 1} lead={<Cover src={asset(c.picture)} size="xs" round />} title={c.name} sub={`${c.episodes} epizód · ${c.listens} vypočutí`} value={watchTime(c.sec)} tone="orange" />
              ))}</Rows> : <Empty />}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
