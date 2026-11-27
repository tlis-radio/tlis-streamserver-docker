'use client';
// Relácie: every show from the CMS, and one show with its episodes and their listens.
import { useEffect, useMemo, useState } from 'react';
import { SearchBox, Segmented } from '../controls';
import { Card, Cover, DataTable, Empty, Loading, PageBar, TitleCell, type Column } from '../kit';
import { useNav } from '../nav';
import { asset, thumb } from './client';
import { LISTEN_RULE, PeriodPills, day, service } from './data';
import { useDashboardPeriod } from './period';
import type { Episode, Show } from './types';

type Filter = 'active' | 'archived' | 'digital';

export function ShowsView() {
  const nav = useNav();
  const [shows, setShows] = useState<Show[] | null>(null);
  const [filter, setFilter] = useState<Filter>('active');
  const [q, setQ] = useState('');
  useEffect(() => { service.getAllShows().then(setShows); }, []);

  const f = q.trim().toLowerCase();
  // a search looks in every category
  const list = (shows ?? []).filter((s) => (f ? s.Title.toLowerCase().includes(f) : s.Filter === filter));

  return (
    <>
      <PageBar title="Relácie">
        <SearchBox value={q} onChange={setQ} placeholder="Hľadať reláciu…" className="py-1.5 px-2.5 text-xs w-48" />
        <Segmented className="bg-gray-800" value={filter} onChange={(v) => { setFilter(v); setQ(''); }}
          options={[{ value: 'active', label: 'Aktívne' }, { value: 'archived', label: 'Archívne' }, { value: 'digital', label: 'Starý archív' }]} />
      </PageBar>
      {!shows ? <Loading text="Načítavam relácie…" /> : !list.length ? <Card><Empty>{f ? 'Nič sa nenašlo.' : 'V tejto kategórii nie sú žiadne relácie.'}</Empty></Card> : (
        <div className="page-pad grid gap-2 grid-cols-[repeat(auto-fill,minmax(132px,1fr))]">
          {list.map((s) => (
            <button key={s.id} onClick={() => nav.go({ view: 'show', slug: s.Slug })} className="bg-gray-800 rounded-lg overflow-hidden hover:bg-gray-700 transition text-left">
              <Cover src={thumb(s.Cover, 320)} alt={s.Title} className="w-full aspect-square !rounded-none" />
              <div className="px-2 py-1.5">
                <div className="text-sm font-medium text-white truncate">{s.Title}</div>
                <div className="text-[11px] text-gray-500">{s.Episodes?.length ?? 0} epizód</div>
              </div>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

type EpRow = Episode & { listens: number };

export function ShowView({ slug }: { slug: string }) {
  const nav = useNav();
  const [period, setPeriod] = useDashboardPeriod();
  const [show, setShow] = useState<Show | null | undefined>(undefined);
  const [episodes, setEpisodes] = useState<Episode[] | null>(null);
  const [counts, setCounts] = useState<Map<string, number> | null>(null);

  useEffect(() => {
    service.getShowBySlug(slug).then(async (s) => {
      setShow(s);
      if (s) setEpisodes(await service.getShowEpisodes(s.id));
    });
  }, [slug]);
  // the same number as on Štatistiky and on the episode page: qualified listens in the shared period
  useEffect(() => {
    if (!episodes) return;
    let off = false;
    service.getQualifiedListenCountsForEpisodes(episodes, period).then((m) => { if (!off) setCounts(m); });
    return () => { off = true; };
  }, [episodes, period]);

  const rows: EpRow[] = useMemo(() => (episodes ?? []).map((e) => ({ ...e, listens: counts?.get(String(e.id)) ?? 0 })), [episodes, counts]);
  const cols: Column<EpRow>[] = [
    {
      key: 'ep', head: 'Epizóda', main: true, sort: (a, b) => a.Title.localeCompare(b.Title),
      cell: (e) => (
        <TitleCell lead={<Cover src={thumb(e.Cover)} />} title={e.Title}
          sub={e.Tags?.length ? <span className="flex gap-1 mt-0.5">{e.Tags.map((t) => <span key={t.Tags_id.id} className="px-1.5 rounded text-[10px] text-white" style={{ backgroundColor: t.Tags_id.Color || '#666' }}>{t.Tags_id.Title}</span>)}</span> : undefined} />
      ),
    },
    { key: 'date', head: 'Dátum', num: true, sort: (a, b) => (a.Date ?? '').localeCompare(b.Date ?? ''), cell: (e) => <span className="text-gray-400">{day(e.Date)}</span> },
    { key: 'listens', head: 'Vypočutia', num: true, title: LISTEN_RULE, sort: (a, b) => a.listens - b.listens, cell: (e) => (counts ? <span className="font-semibold text-blue-400">{e.listens}</span> : '…') },
  ];

  return (
    <>
      <PageBar crumbs={[{ label: 'Relácie', go: () => nav.go({ view: 'shows' }) }, { label: show?.Title ?? slug }]}>
        <PeriodPills value={period} onChange={setPeriod} />
      </PageBar>
      {show === undefined ? <Loading /> : !show ? <Card><Empty>Relácia nebola nájdená.</Empty></Card> : (
        <>
          <div className="card flex gap-3 mb-3">
            <Cover src={asset(show.Cover)} alt={show.Title} size="lg" />
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-bold text-white">{show.Title}</h2>
              {show.Description && <p className="text-gray-300 text-xs mt-1 line-clamp-3 max-w-[100ch]">{show.Description}</p>}
              <div className="text-gray-400 text-xs mt-1.5">
                {show.Cast?.length > 0 && <>{show.Cast.map((c) => c.Cast_id.Name).join(', ')} · </>}
                {episodes ? `${episodes.length} epizód` : '…'}
                {counts && <> · <span className="text-blue-400">{rows.reduce((n, e) => n + e.listens, 0)} vypočutí</span></>}
              </div>
            </div>
          </div>
          <Card flush title="Epizódy" hint={`${LISTEN_RULE} Klik otvorí analytiku epizódy.`}>
            {!episodes ? <Empty>Načítavam…</Empty> : (
              <DataTable rows={rows} columns={cols} rowKey={(e) => e.id} defaultSort={{ key: 'date', desc: true }} pageSize={50}
                empty="Táto relácia nemá zverejnené epizódy." onRow={(e) => nav.go({ view: 'episode', slug, id: String(e.id) })} />
            )}
          </Card>
        </>
      )}
    </>
  );
}
