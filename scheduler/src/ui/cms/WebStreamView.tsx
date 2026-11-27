'use client';
// Naživo na webe: how many people had the live player on tlis.sk open (samples the website stores in the CMS),
// the last broadcast and the best live episodes. Icecast's own numbers are under Poslucháči streamu.
import { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, Cover, Empty, Loading, PageBar, Pills, Row, Rows, Stat, Stats, Tile, chart } from '../kit';
import { useNav } from '../nav';
import { asset, thumb } from './client';
import { day, service } from './data';
import type { Episode } from './types';

type Range = '1h' | '24h' | '7d' | '30d' | 'all';
const RANGES: { value: Range; label: string }[] = [{ value: '1h', label: '1 hodina' }, { value: '24h', label: '24 hodín' }, { value: '7d', label: '7 dní' }, { value: '30d', label: '30 dní' }, { value: 'all', label: 'Všetko' }];
const SPAN: Record<Range, number> = { '1h': 3_600_000, '24h': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000, all: Infinity };
// one point = the most listeners at once within: a minute, half an hour, an hour, four hours, a day
const STEP: Record<Range, number> = { '1h': 60_000, '24h': 1_800_000, '7d': 3_600_000, '30d': 4 * 3_600_000, all: 86_400_000 };

type Sample = { id: number; count: number; date_created: string };
type Session = { episode_id: string; session_id: string; date_created: string };

export default function WebStreamView() {
  const nav = useNav();
  const [range, setRange] = useState<Range>('24h');
  const [d, setD] = useState<{ samples: Sample[]; episodes: Episode[]; sessions: Session[]; slugs: Map<string, string> } | null>(null);
  useEffect(() => {
    Promise.all([service.getAllStreamListeners(), service.getEpisodeStreamStats()])
      .then(([samples, st]) => setD({ samples, episodes: st.episodes, sessions: st.sessions, slugs: st.episodeShowSlugs }));
  }, []);

  const insights = useMemo(() => (d ? service.getStreamListenerInsights(d.samples, d.episodes, d.sessions, d.slugs) : null), [d]);
  const series = useMemo(() => {
    const buckets = new Map<number, number>();
    const now = Date.now(), tz = new Date().getTimezoneOffset() * 60_000;
    (d?.samples ?? []).forEach((s) => {
      const t = new Date(s.date_created).getTime();
      if (now - t > SPAN[range]) return;
      // local-time buckets, so a day starts at midnight here
      const k = Math.floor((t - tz) / STEP[range]) * STEP[range] + tz;
      buckets.set(k, Math.max(buckets.get(k) ?? 0, s.count));
    });
    return [...buckets.entries()].map(([at, listeners]) => ({ at, listeners })).sort((a, b) => a.at - b.at);
  }, [d, range]);

  const tick = (t: number) => new Date(t).toLocaleString('sk-SK', range === '1h' || range === '24h' ? { hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric', ...(range === '7d' && { hour: '2-digit' }) });
  const peak = series.length ? Math.max(...series.map((p) => p.listeners)) : null;
  const last = insights?.lastStream ?? null;
  const open = (slug: string | null, id: string | number) => { if (slug) nav.go({ view: 'episode', slug, id: String(id) }); };
  const minutes = (ms: number) => { const m = Math.max(0, Math.round(ms / 60_000)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };

  return (
    <>
      <PageBar title="Naživo na webe"><Pills value={range} options={RANGES} onChange={setRange} /></PageBar>
      {!d ? <Loading text="Načítavam poslucháčov vysielania…" /> : !d.samples.length ? <Card><Empty>Zatiaľ nie sú dáta o poslucháčoch vysielania.</Empty></Card> : (
        <>
          <Stats className="md:grid-cols-3">
            <Stat label="Najviac naraz vo zvolenom období" tone="blue" value={peak ?? '—'} />
            <Stat label="Najviac naraz v histórii" tone="orange" value={insights?.allTimePeak?.count ?? '—'} sub={insights?.allTimePeak ? day(insights.allTimePeak.date) : undefined} />
            <Stat label="Posledné vysielanie" tone="red" value={last ? last.episode?.Title ?? day(last.start) : '—'} sub={last ? day(last.start) : undefined} />
          </Stats>

          <Card className="mb-3" title="Poslucháči v čase" hint="Najviac súbežných poslucháčov prehrávača na webe v danom úseku.">
            {series.length ? (
              <ResponsiveContainer width="100%" height={300}>
                <LineChart data={series}>
                  <CartesianGrid {...chart.grid} />
                  <XAxis dataKey="at" {...chart.axis} tickFormatter={tick} minTickGap={40} type="number" scale="time" domain={['dataMin', 'dataMax']} />
                  <YAxis {...chart.axis} allowDecimals={false} width={32} />
                  <Tooltip {...chart.tooltip} labelFormatter={(v) => new Date(Number(v)).toLocaleString('sk-SK')} />
                  <Line type="monotone" dataKey="listeners" stroke={chart.color.blue} name="Súbežní poslucháči" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            ) : <Empty>Pre zvolené obdobie nie sú dáta.</Empty>}
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-start">
            <Card title="Posledné vysielanie">
              {last ? (
                <>
                  <button className="flex gap-3 mb-3 text-left w-full" disabled={!last.episode || !last.showSlug} onClick={() => last.episode && open(last.showSlug, last.episode.id)}>
                    <Cover src={asset(last.episode?.Cover)} size="lg" />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-white truncate">{last.episode?.Title ?? 'Nepriradená epizóda'}</div>
                      <div className="text-gray-400 text-xs mt-1">
                        {new Date(last.start).toLocaleString('sk-SK')} – {new Date(last.end).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' })}
                      </div>
                      <div className="text-gray-500 text-[11px] mt-0.5">trvanie {minutes(new Date(last.end).getTime() - new Date(last.start).getTime())}</div>
                    </div>
                  </button>
                  <div className="grid grid-cols-3 gap-2">
                    <Tile label="Špička súbežne" tone="blue" value={last.peakListeners} />
                    <Tile label="Priemer súbežne" value={Math.round(last.avgListeners)} />
                    <Tile label="Unikátni poslucháči" value={last.uniqueListeners || '—'} />
                  </div>
                </>
              ) : <Empty>Zatiaľ nie sú dáta o vysielaní.</Empty>}
            </Card>
            <Card title="Najlepšie epizódy naživo" hint="Podľa počtu unikátnych poslucháčov počas vysielania.">
              {insights?.topEpisodes.length ? <Rows>{insights.topEpisodes.map((x, i) => (
                <Row key={x.episode.id} rank={i + 1} onClick={x.showSlug ? () => open(x.showSlug, x.episode.id) : undefined} lead={<Cover src={thumb(x.episode.Cover)} />}
                  title={x.episode.Title} sub={`${day(x.episode.Date)} · špička ${x.peakListeners}`} value={x.uniqueListeners} tone="purple" />
              ))}</Rows> : <Empty />}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
