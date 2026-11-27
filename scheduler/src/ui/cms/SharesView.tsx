'use client';
// Zdieľania: how often episodes were shared from tlis.sk, and which ones.
import { useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, Cover, DataTable, Empty, Loading, PageBar, Pills, Row, Rows, Stat, Stats, TitleCell, chart, type Column } from '../kit';
import { thumb } from './client';
import { useShares, type Share } from './data';

type Range = '24h' | '7d' | '30d' | 'all';
const RANGES: { value: Range; label: string }[] = [{ value: '24h', label: '24 hodín' }, { value: '7d', label: '7 dní' }, { value: '30d', label: '30 dní' }, { value: 'all', label: 'Všetko' }];
const SPAN: Record<Range, number> = { '24h': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000, all: Infinity };

export default function SharesView() {
  const shares = useShares();
  const [range, setRange] = useState<Range>('30d');

  const inRange = useMemo(() => (shares ?? []).filter((s) => Date.now() - new Date(s.date_created).getTime() <= SPAN[range]), [shares, range]);

  // per hour, 3 hours, day or week, depending on the range
  const series = useMemo(() => {
    const buckets = new Map<string, number>();
    inRange.forEach((s) => {
      const d = new Date(s.date_created);
      if (range === '24h') d.setMinutes(0, 0, 0);
      else if (range === '7d') d.setHours(Math.floor(d.getHours() / 3) * 3, 0, 0, 0);
      else { if (range === 'all') d.setDate(d.getDate() - d.getDay()); d.setHours(0, 0, 0, 0); }
      const k = d.toISOString();
      buckets.set(k, (buckets.get(k) ?? 0) + 1);
    });
    return [...buckets.entries()].map(([timestamp, n]) => ({ timestamp, shares: n })).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  }, [inRange, range]);

  const top = useMemo(() => {
    const by = new Map<number, { id: number; name: string; cover?: string; count: number }>();
    inRange.forEach((s) => {
      if (!s.episode?.id) return;
      const x = by.get(s.episode.id) ?? { id: s.episode.id, name: s.episode.Title ?? s.name, cover: s.episode.Cover, count: 0 };
      x.count++;
      by.set(s.episode.id, x);
    });
    return [...by.values()].sort((a, b) => b.count - a.count).slice(0, 10);
  }, [inRange]);

  const tick = (t: string) => new Date(t).toLocaleString('sk-SK', range === '24h' ? { hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric' });
  const cols: Column<Share>[] = [
    { key: 'time', head: 'Čas', className: 'whitespace-nowrap tabular-nums text-gray-400', cell: (s) => new Date(s.date_created).toLocaleString('sk-SK') },
    { key: 'name', head: 'Epizóda', main: true, cell: (s) => <TitleCell lead={<Cover src={thumb(s.episode?.Cover)} size="xs" />} title={s.episode?.Title ?? s.name} /> },
  ];

  return (
    <>
      <PageBar title="Zdieľania"><Pills value={range} options={RANGES} onChange={setRange} /></PageBar>
      {!shares ? <Loading text="Načítavam zdieľania…" /> : (
        <>
          <Stats className="md:grid-cols-3">
            <Stat label="Zdieľania v období" tone="purple" value={inRange.length} sub={`${shares.length} celkovo`} />
            <Stat label="Zdieľané epizódy" tone="blue" value={new Set(inRange.map((s) => s.episode?.id).filter(Boolean)).size} />
            <Stat label="Najzdieľanejšia" tone="red" value={top[0]?.name ?? '—'} sub={top[0] ? `${top[0].count}×` : undefined} />
          </Stats>

          <div className="grid grid-cols-1 xl:grid-cols-5 gap-3 mb-3 items-start">
            <Card className="xl:col-span-3" title="Zdieľania v čase" hint="Počet zdieľaní epizód za zvolené obdobie.">
              {series.length ? (
                <ResponsiveContainer width="100%" height={300}>
                  <LineChart data={series}>
                    <CartesianGrid {...chart.grid} />
                    <XAxis dataKey="timestamp" {...chart.axis} tickFormatter={tick} minTickGap={40} />
                    <YAxis {...chart.axis} allowDecimals={false} width={32} />
                    <Tooltip {...chart.tooltip} labelFormatter={(v) => new Date(String(v)).toLocaleString('sk-SK')} />
                    <Line type="monotone" dataKey="shares" stroke={chart.color.purple} name="Zdieľania" strokeWidth={2} dot={series.length < 40} />
                  </LineChart>
                </ResponsiveContainer>
              ) : <Empty>Pre zvolené obdobie nie sú dáta.</Empty>}
            </Card>
            <Card className="xl:col-span-2" title="Najzdieľanejšie epizódy" hint="Vo zvolenom období.">
              {top.length ? <Rows>{top.map((x, i) => (
                <Row key={x.id} rank={i + 1} lead={<Cover src={thumb(x.cover)} size="xs" />} title={x.name} value={x.count} tone="purple" meter={(x.count / top[0].count) * 100} />
              ))}</Rows> : <Empty />}
            </Card>
          </div>

          <Card flush title="Posledné zdieľania">
            <DataTable rows={inRange} columns={cols} rowKey={(s) => s.id} pageSize={25} empty="Pre zvolené obdobie nie sú dáta." />
          </Card>
        </>
      )}
    </>
  );
}
