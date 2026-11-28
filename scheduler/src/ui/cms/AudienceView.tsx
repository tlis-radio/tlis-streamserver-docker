'use client';
// Poslucháči webu: who listens on tlis.sk (anonymous session ids). One-off vs returning, listened vs only started,
// and every listener. #/audience?show=<slug>&episode=<id> narrows it, &session=<id> opens one listener.
import { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Select } from '../controls';
import { Badge, Card, DataTable, Loading, PageBar, chart, type Column } from '../kit';
import { useNav } from '../nav';
import { LISTEN_RULE, dayTime, service, useBulk } from './data';
import type { Episode, Show, UserAggregate } from './types';
import UserModal from './UserModal';

const PIE = [chart.color.gray, chart.color.tlis];
const share = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

function Split({ title, hint, a, b }: { title: string; hint?: string; a: { label: string; value: number; note?: React.ReactNode }; b: { label: string; value: number } }) {
  const total = a.value + b.value;
  return (
    <Card title={title} hint={hint}>
      <div className="flex items-center gap-3">
        <div className="w-28 flex-shrink-0">
          <ResponsiveContainer width="100%" height={112}>
            <PieChart>
              <Pie data={[{ name: a.label, value: a.value }, { name: b.label, value: b.value }]} dataKey="value" nameKey="name" innerRadius={28} outerRadius={48} paddingAngle={2} stroke="none">
                {PIE.map((c) => <Cell key={c} fill={c} />)}
              </Pie>
              <Tooltip {...chart.tooltip} itemStyle={{ color: '#fff' }} />
            </PieChart>
          </ResponsiveContainer>
        </div>
        <div className="flex-1 grid grid-cols-2 gap-4 min-w-0">
          {[{ ...a, color: 'text-gray-300' }, { ...b, note: undefined, color: 'text-red-400' }].map((x) => (
            <div key={x.label} className="min-w-0">
              <div className="text-xs text-gray-400 mb-1">{x.label}</div>
              <div className={`text-lg font-bold tabular-nums ${x.color}`}>{x.value}</div>
              <div className="text-[11px] text-gray-500 mt-0.5">{share(x.value, total)} %</div>
              {x.note && <div className="text-[11px] text-gray-500">{x.note}</div>}
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

function Histogram({ title, hint, data, color }: { title: string; hint?: string; data: { bucket: string; count: number }[]; color: string }) {
  return (
    <Card title={title} hint={hint}>
      <ResponsiveContainer width="100%" height={190}>
        <BarChart data={data}>
          <CartesianGrid {...chart.grid} />
          <XAxis dataKey="bucket" {...chart.axis} />
          <YAxis {...chart.axis} allowDecimals={false} width={36} />
          <Tooltip {...chart.tooltip} cursor={{ fill: '#ffffff10' }} />
          <Bar dataKey="count" name="Poslucháči" fill={color} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </Card>
  );
}

const episodeIdsOf = (show: Show | undefined, episodes: Episode[]) => {
  const ids = new Set((show?.Episodes ?? []).map((e) => String(typeof e.Episodes_id === 'object' ? e.Episodes_id?.id : e.Episodes_id)));
  if (show) episodes.forEach((ep) => { const s = (ep.Show_Id as unknown as { id?: number })?.id ?? ep.Show_Id; if (s && String(s) === String(show.id)) ids.add(String(ep.id)); });
  return ids;
};

export default function AudienceView() {
  const nav = useNav();
  const { data, progress, message } = useBulk();
  const params = nav.route.params ?? {};
  const [showId, setShowId] = useState('all');
  const [episodeId, setEpisodeId] = useState('all');

  // a link from an episode page arrives with ?show=<slug>&episode=<id>: applied once, then the selects are free
  const [prefilled, setPrefilled] = useState(false);
  useEffect(() => {
    if (prefilled || !data) return;
    const show = params.show ? data.shows.find((s) => s.Slug === params.show) : undefined;
    if (show) { setShowId(String(show.id)); if (params.episode) setEpisodeId(params.episode); }
    setPrefilled(true);
  }, [data, params.show, params.episode, prefilled]);

  const overview = useMemo(() => {
    if (!data) return null;
    return service.getUserOverviewStats(data, showId === 'all' ? undefined : { showId: Number(showId), ...(episodeId !== 'all' && { episodeId }) });
  }, [data, showId, episodeId]);

  const episodeById = useMemo(() => new Map((data?.episodes ?? []).map((e) => [String(e.id), e])), [data]);
  const showEpisodes = useMemo(() => {
    if (!data || showId === 'all') return [];
    const ids = episodeIdsOf(data.shows.find((s) => String(s.id) === showId), data.episodes);
    return data.episodes.filter((e) => ids.has(String(e.id))).sort((a, b) => new Date(b.Date).getTime() - new Date(a.Date).getTime());
  }, [data, showId]);

  // an episode belongs to a show through the show's episode list, not through a field of its own
  const showOf = useMemo(() => (data ? service.buildShowEpisodeIndex(data.shows, data.episodes).showByEpisodeId : new Map<string, Show>()), [data]);
  const favorite = (id: string | null) => (id && showOf.get(id)?.Title) || '—';
  const time = (d: string) => new Date(d).getTime() || 0;
  const openUser = (session: string) => nav.go({ view: 'audience', params: { ...params, session } });

  const cols: Column<UserAggregate>[] = [
    { key: 'last', head: 'Posledná aktivita', sort: (a, b) => time(a.lastSeen) - time(b.lastSeen), className: 'whitespace-nowrap tabular-nums', cell: (u) => dayTime(u.lastSeen) },
    { key: 'fav', head: 'Obľúbená relácia', main: true, cell: (u) => <span className="text-white">{favorite(u.favoriteEpisodeId)}</span> },
    { key: 'episodes', head: 'Epizódy', num: true, sort: (a, b) => a.episodeCount - b.episodeCount, cell: (u) => u.episodeCount },
    { key: 'done', head: 'Priem. dopočutie', num: true, hide: 'md', sort: (a, b) => a.avgCompletionPct - b.avgCompletionPct, cell: (u) => `${u.avgCompletionPct.toFixed(0)} %` },
    {
      key: 'type', head: 'Typ', className: 'whitespace-nowrap',
      cell: (u) => (
        <span className="flex gap-1">
          <Badge tone={u.bounceClass === 'bounce' ? 'gray' : 'red'}>{u.bounceClass === 'bounce' ? 'jednorazový' : 'vracia sa'}</Badge>
          <Badge tone={u.hasQualifiedListen ? 'blue' : 'gray'} title={LISTEN_RULE}>{u.hasQualifiedListen ? 'vypočutie' : 'spustenie'}</Badge>
          {u.isAnonymous && <Badge title="Bez súhlasu s cookies: nevieme, či je to naozaj nový poslucháč">bez cookies</Badge>}
        </span>
      ),
    },
  ];

  const o = overview;
  return (
    <>
      <PageBar title="Poslucháči webu">
        <Select small className="w-60 bg-gray-800 border-gray-800" value={showId} onChange={(v) => { setShowId(v); setEpisodeId('all'); }}
          options={[{ value: 'all', label: 'Všetky relácie' }, ...(data?.shows ?? []).map((s) => ({ value: String(s.id), label: s.Title }))]} />
        <Select small className="w-60 bg-gray-800 border-gray-800" value={episodeId} onChange={setEpisodeId} disabled={showId === 'all'}
          options={[{ value: 'all', label: 'Všetky epizódy' }, ...showEpisodes.map((e) => ({ value: String(e.id), label: e.Title }))]} />
      </PageBar>

      {!o ? <Loading text={message} progress={progress} /> : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-4 gap-3 mb-3 items-start">
            <Split title="Jednorazoví vs. vracajúci sa"
              a={{
                label: 'Jednorazoví', value: o.bounceVsReturning.bounce,
                note: o.bounceVsReturning.bounce > 0 ? <span title="Bez cookies dostanú pri každej návšteve nové ID: môžu sa vracať a nevidíme to.">{o.bounceAnonymity.anonymous} ({share(o.bounceAnonymity.anonymous, o.bounceVsReturning.bounce)} %) bez cookies</span> : undefined,
              }}
              b={{ label: 'Vracajúci sa', value: o.bounceVsReturning.returning }} />
            <Split title="Vypočuli vs. iba spustili"
              a={{ label: 'Iba spustili', value: o.listenVsStart.startedOnly }} b={{ label: 'Vypočuli', value: o.listenVsStart.listened }} />
            <Histogram title="Počet epizód na poslucháča" data={o.episodesPerUserHistogram} color={chart.color.blue} />
            <Histogram title="Rozloženie dopočutia" data={o.completionDistribution} color={chart.color.purple} />
          </div>

          <Card flush title={`Poslucháči (${o.users.length})`}>
            <DataTable rows={o.users} columns={cols} rowKey={(u) => u.sessionId} pageSize={50} defaultSort={{ key: 'last', desc: true }} onRow={(u) => openUser(u.sessionId)} />
          </Card>
        </>
      )}

      {params.session && <UserModal sessionId={params.session} onClose={() => nav.go({ view: 'audience', params: { ...params, session: '' } })} />}
    </>
  );
}
