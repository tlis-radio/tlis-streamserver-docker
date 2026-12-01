'use client';
// Prepisovňa: the archive (every CMS episode with audio) and how far its processing is.
//   top     play / pause, the model, the headline numbers (how much is done, speed, time left, how much is speech)
//   middle  what is being transcribed right now (live text) and the queue (drag to reorder)
//   bottom  every episode with its Transcript / Embedding state, the saved highlights, and search in all transcripts
// A separate worker container does the work and talks to /api/transcribe/worker/* (see lib/transcribe.ts).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowDown, faArrowUp, faArrowsRotate, faCheck, faGripVertical, faPause, faPlay, faPlus, faRotateRight, faTrash, faXmark } from '@fortawesome/free-solid-svg-icons';
import { api } from './api';
import { SearchBox, Segmented, Select } from './controls';
import { confirmDialog, toast } from './dialogs';
import { Badge, Card, DataTable, Empty, ErrorBox, Loading, Meter, PageBar, Stat, Stats, Tile, TitleCell, cx, type Column } from './kit';
import { HighlightItem } from './HighlightItem';
import { TranscriptDrawer } from './TranscriptPanel';
import {
  KINDS, MODEL_LABEL, STATES, VAD_LABEL, clockMs, dayOf, hms, hours, isOpen, pct, span, speedOf, speedText,
  type ArchiveRow, type Highlight, type HighlightKind, type HighlightState, type Overview, type SearchHit,
} from './transcripts';

type Tab = 'archive' | 'search';
/** open = new + approved: what still needs someone's attention */
type HState = 'open' | HighlightState | 'all';
type Filter = 'all' | 'done' | 'todo' | 'failed';
type Full = Overview & { episodes: ArchiveRow[] };

export default function TranscriptsView() {
  const [data, setData] = useState<Full | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>('archive');
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<{ id: string; atMs?: number } | null>(null);
  const [highlights, setHighlights] = useState<Highlight[] | null>(null);
  const [hState, setHState] = useState<HState>('open'); // used and rejected ones stay out of the way until asked for
  const [hKind, setHKind] = useState<HighlightKind | 'all'>('all');
  const [hTag, setHTag] = useState('');
  const [hq, setHq] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const sig = useRef('');

  // the list of episodes is big and changes rarely: the 5-second refresh asks without it, and the full list is
  // fetched again only when something finished or the queue changed
  const apply = useCallback((d: Overview) => {
    setErr('');
    setData((cur) => (d.episodes ? (d as Full) : cur ? { ...cur, ...d, episodes: cur.episodes } : cur));
  }, []);
  const load: (full: boolean, sync?: boolean) => Promise<void> = useCallback((full: boolean, sync = false) => api<Overview>(`/api/transcribe?${full ? '' : 'light=1'}${sync ? '&sync=1' : ''}`)
    .then((d) => {
      const s = `${d.stats.done}/${d.stats.failed}/${d.stats.episodes}/${d.queue.map((x) => x.episodeId).join(',')}`;
      if (!d.episodes && s !== sig.current) { sig.current = s; return load(true); }
      sig.current = s;
      apply(d);
    }).catch((e) => setErr((e as Error).message)), [apply]);
  useEffect(() => { load(true); const id = setInterval(() => load(false), 5000); return () => clearInterval(id); }, [load]);

  const act = async (body: Record<string, unknown>, done?: string) => {
    setBusy(true);
    try { const d = await api<Overview>('/api/transcribe', { method: 'POST', json: body }); sig.current = ''; apply(d); if (done) toast(done); }
    catch (e) { toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  };

  // the highlights: loaded at the start, after a transcript drawer closes, and when their number changes (an agent added some)
  const hlCount = data?.stats.highlights;
  const loadHighlights = useCallback(() => api<Highlight[]>('/api/transcribe/highlights').then(setHighlights).catch((e) => setErr((e as Error).message)), []);
  useEffect(() => { if (!open) loadHighlights(); }, [open, hlCount, loadHighlights]);
  const tags = useMemo(() => [...new Set((highlights ?? []).flatMap((h) => h.tags))].sort((a, b) => a.localeCompare(b, 'sk')), [highlights]);
  const hlShown = useMemo(() => {
    const n = hq.trim().toLowerCase();
    return (highlights ?? []).filter((h) => (hState === 'all' || (hState === 'open' ? isOpen(h) : h.status === hState))
      && (hKind === 'all' || h.kind === hKind) && (!hTag || h.tags.includes(hTag))
      && (!n || `${h.text} ${h.note ?? ''} ${h.title} ${h.show ?? ''} ${h.tags.join(' ')}`.toLowerCase().includes(n)));
  }, [highlights, hState, hKind, hTag, hq]);
  const hlCountOf = (s: HState) => (highlights ?? []).filter((h) => (s === 'all' || (s === 'open' ? isOpen(h) : h.status === s))).length;
  useEffect(() => {
    if (tab !== 'search') return;
    if (q.trim().length < 2) { setHits(null); return; }
    const id = setTimeout(() => api<SearchHit[]>(`/api/transcribe/search?q=${encodeURIComponent(q)}&limit=100`).then(setHits).catch((e) => setErr((e as Error).message)), 300);
    return () => clearTimeout(id);
  }, [tab, q]);

  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (data?.episodes ?? []).filter((e) => (tab !== 'archive' || !n || `${e.title} ${e.show ?? ''}`.toLowerCase().includes(n))
      && (filter === 'all' || (filter === 'done' && e.transcript?.status === 'done') || (filter === 'failed' && e.transcript?.status === 'failed') || (filter === 'todo' && e.transcript?.status !== 'done')));
  }, [data, q, filter, tab]);

  if (!data) return <><PageBar title="Prepisovňa" />{err ? <ErrorBox>{err}</ErrorBox> : <Loading text="Načítavam archív…" />}</>;
  const { stats, queue, active } = data;
  const can = data.canControl;
  const worker = data.workers.find((w) => w.online) ?? data.workers[0];
  const waiting = queue.filter((x) => !x.running);
  const move = (id: string, to: number) => {
    const ids = waiting.map((x) => x.episodeId).filter((x) => x !== id);
    ids.splice(Math.max(0, Math.min(ids.length, to)), 0, id);
    act({ action: 'reorder', ids });
  };

  const columns: Column<ArchiveRow>[] = [
    { key: 'title', head: 'Epizóda', main: true, cell: (e) => <TitleCell title={e.title} sub={[e.show, dayOf(e.date)].filter(Boolean).join(' · ')} />, sort: (a, b) => a.title.localeCompare(b.title, 'sk') },
    { key: 'len', head: 'Dĺžka', num: true, cell: (e) => hms(e.durationSec), sort: (a, b) => a.durationSec - b.durationSec },
    {
      key: 'tr', head: 'Transcript', title: 'Prepis reči na text', cell: (e) => {
        const t = e.transcript;
        // waiting in the queue wins over an older result (a failed attempt or a transcript about to be replaced)
        if (e.queued != null && t?.status !== 'running') return <Badge tone="blue" title={t ? (t.status === 'failed' ? 'Ďalší pokus po chybe' : 'Prepíše sa znova') : undefined}>vo fronte #{e.queued + 1}</Badge>;
        if (!t) return <Badge>nie</Badge>;
        if (t.status === 'running') return <Badge tone="yellow">{t.stalled ? 'čaká na worker' : `prepisuje sa ${pct(t.progressSec, t.durationSec)} %`}</Badge>;
        if (t.status === 'failed') return <Badge tone="red" title={t.error ?? ''}>chyba</Badge>;
        return <Badge tone="green">hotovo</Badge>;
      },
    },
    {
      key: 'took', head: 'Trvalo / dĺžka', num: true, hide: 'md', title: 'Ako dlho prepis trval oproti dĺžke nahrávky',
      cell: (e) => (e.transcript?.status === 'done' ? <span>{hms(e.transcript.workSec)} / {hms(e.transcript.durationSec)} <span className="text-gray-500">· {speedText(speedOf(e.transcript))}</span></span> : <span className="text-gray-600">—</span>),
      sort: (a, b) => (speedOf(a.transcript ?? { workSec: 0, durationSec: 0, progressSec: 0, status: '' }) ?? 0) - (speedOf(b.transcript ?? { workSec: 0, durationSec: 0, progressSec: 0, status: '' }) ?? 0),
    },
    {
      key: 'speech', head: 'Reč', num: true, hide: 'lg', title: 'Koľko z nahrávky je reč; zvyšok je hudba a ticho',
      cell: (e) => (e.transcript?.status === 'done' ? `${pct(e.transcript.speechSec, e.transcript.durationSec)} %` : <span className="text-gray-600">—</span>),
      sort: (a, b) => pct(a.transcript?.speechSec ?? 0, a.transcript?.durationSec ?? 0) - pct(b.transcript?.speechSec ?? 0, b.transcript?.durationSec ?? 0),
    },
    { key: 'emb', head: 'Embedding', hide: 'md', title: 'Zatiaľ sa neukladajú (príde so serverom Y-Net)', cell: () => <Badge>zatiaľ nie</Badge> },
    {
      key: 'hl', head: 'Highlighty', num: true, hide: 'lg', title: '✓ = z epizódy sú už highlighty vybraté',
      cell: (e) => (
        <span title={e.extractedAt ? `Prešiel ${e.extractedBy ?? '?'} ${new Date(e.extractedAt).toLocaleDateString('sk-SK')}` : e.transcript?.status === 'done' ? 'Ešte nikto neprešiel' : undefined}>
          {e.highlights ? e.highlights : <span className="text-gray-600">0</span>}
          {e.extractedAt ? <FontAwesomeIcon icon={faCheck} className="ml-1.5 text-green-400 text-[10px]" /> : null}
        </span>
      ),
      sort: (a, b) => a.highlights - b.highlights || Number(!!a.extractedAt) - Number(!!b.extractedAt),
    },
    {
      key: 'act', className: 'whitespace-nowrap text-right', cell: (e) => !can ? null : (
        <span onClick={(ev) => ev.stopPropagation()}>
          {e.queued != null
            ? e.transcript?.status === 'running' ? null : <button className="btn-ghost" title="Odobrať z fronty" onClick={() => act({ action: 'remove', episodeId: e.id })}><FontAwesomeIcon icon={faXmark} />z fronty</button>
            : <button className="btn-ghost" title={e.transcript ? 'Prepísať znova (starý prepis sa nahradí)' : 'Pridať do fronty'}
              onClick={async () => {
                if (e.transcript?.status === 'done' && !await confirmDialog({ title: 'Prepísať znova?', text: `Keď na epizódu príde rad, starý prepis sa nahradí novým. Highlighty ostanú.${e.edits ? ` Stratí sa ${e.edits} ručne opravených viet.` : ''}`, confirmLabel: 'Do fronty' })) return;
                act({ action: 'add', episodeId: e.id }, 'Pridané do fronty');
              }}>
              <FontAwesomeIcon icon={e.transcript ? faRotateRight : faPlus} />{e.transcript ? 'znova' : 'do fronty'}
            </button>}
        </span>
      ),
    },
  ];

  return (
    <>
      <PageBar title="Prepisovňa">
        <span className="flex items-center gap-1.5 text-xs text-gray-400" title={worker ? `${worker.name} · ${worker.device} · ${worker.threads} vlákna` : 'Kontajner transcribe sa ešte neozval'}>
          <span className={cx('w-2 h-2 rounded-full', worker?.online ? 'bg-green-500' : 'bg-gray-600')} />
          {worker?.online ? `worker ${worker.state === 'working' ? 'prepisuje' : worker.state === 'prepare' ? 'sa pripravuje' : worker.state === 'speakers' ? 'triedi hlasy' : worker.state === 'paused' ? 'stojí' : 'čaká'}` : 'worker offline'}
        </span>
        <Select small align="right" value={data.model} disabled={!can || busy} onChange={(m) => act({ action: 'model', model: m }, 'Model platí od ďalšej epizódy')}
          options={data.models.map((m) => ({ value: m, label: MODEL_LABEL[m] ?? m }))} />
        <Select small align="right" value={data.vad} disabled={!can || busy} onChange={(v) => act({ action: 'vad', vad: v }, 'Platí od ďalšej epizódy')}
          options={Object.keys(VAD_LABEL).map((v) => ({ value: v, label: VAD_LABEL[v] }))} />
        <button className={data.speakers ? 'pill-on' : 'pill'} disabled={!can || busy} title="Rozpoznávať, kto hovorí (platí od ďalšej epizódy; prepis trvá o niečo dlhšie)" onClick={() => act({ action: 'speakers', on: !data.speakers })}>Rečníci</button>
        <button className="pill" title="Načítať zoznam epizód z CMS znova" onClick={() => load(true, true)}><FontAwesomeIcon icon={faArrowsRotate} /></button>
        <button className={data.paused ? 'btn-primary !py-1.5 !px-3 !text-xs' : 'btn'} disabled={!can || busy} onClick={() => act({ action: data.paused ? 'play' : 'pause' })}>
          <FontAwesomeIcon icon={data.paused ? faPlay : faPause} />{data.paused ? 'Spustiť' : 'Pozastaviť'}
        </button>
      </PageBar>
      <ErrorBox>{err || data.syncError}</ErrorBox>

      <Stats>
        <Stat label="Prepísané epizódy" tone="green" value={`${stats.done} / ${stats.episodes}`}
          sub={`${pct(stats.doneSec, stats.totalSec)} % archívu · ${hours(stats.doneSec)} z ${hours(stats.totalSec)}${stats.failed ? ` · ${stats.failed} s chybou` : ''}`} />
        <Stat label="Rýchlosť" tone="blue" value={speedText(stats.speed)}
          sub={stats.speed ? `hodina audia za ${span(3600 / stats.speed)}` : 'zmeria sa pri prvej epizóde'} />
        <Stat label="Zostáva" tone="yellow" value={stats.etaSec != null ? span(stats.etaSec) : '—'} sub="pri nepretržitom behu týmto tempom" />
        <Stat label="Reč v nahrávkach" tone="purple" value={stats.doneSec ? `${pct(stats.speechSec, stats.doneSec)} %` : '—'}
          sub={stats.doneSec ? `zvyšok hudba a ticho · ${stats.words.toLocaleString('sk-SK')} slov` : 'hudbu a ticho worker preskakuje'} />
      </Stats>

      <Card flush title={`Highlighty (${hlCountOf('open')})`}
        hint={`Klik rozbalí, ▶ otvorí prepis na tom mieste. Vybraté z ${stats.extracted} z ${stats.done} prepísaných epizód.`}
        actions={(
          <>
            <Segmented value={hState} onChange={setHState} options={[
              { value: 'open', label: `Otvorené ${hlCountOf('open')}` }, ...STATES.map((s) => ({ value: s.value as HState, label: `${s.label} ${hlCountOf(s.value)}` })), { value: 'all', label: `Všetky ${hlCountOf('all')}` },
            ]} />
            <Select small value={hKind} onChange={setHKind} options={[{ value: 'all' as const, label: 'Všetky druhy' }, ...KINDS.map((k) => ({ value: k.value, label: k.label }))]} />
            {tags.length > 0 && <Select small value={hTag} onChange={setHTag} options={[{ value: '', label: 'Všetky tagy' }, ...tags.map((t) => ({ value: t, label: `#${t}` }))]} />}
            <SearchBox value={hq} onChange={setHq} placeholder="Hľadať v highlightoch" className="!py-1 w-52 max-w-full text-xs" />
          </>
        )}>
        {highlights === null ? <Empty>Načítavam…</Empty> : hlShown.length ? (
          <div className="max-h-[50vh] overflow-y-auto border-t border-gray-700">
            {hlShown.map((h) => (
              <HighlightItem key={h.id} h={h} compact showEpisode openTitle="Otvoriť prepis na tomto mieste" onOpen={() => setOpen({ id: h.episodeId, atMs: h.startMs })} onChanged={() => { loadHighlights(); load(false); }} />
            ))}
          </div>
        ) : <Empty>{highlights.length ? 'Tomuto filtru nič nezodpovedá.' : 'Zatiaľ žiadne. Otvor prepis a pri vete klikni na hviezdičku, alebo ich nechaj nájsť agenta cez MCP (search_transcripts, add_highlight).'}</Empty>}
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 mb-3 items-start">
        <Card title="Práve sa prepisuje" hint={data.paused ? 'Pozastavené: worker drží rozrobenú epizódu a čaká.' : 'Jedna epizóda naraz, text pribúda priebežne.'}>
          {active.length ? active.map((a) => {
            // first it gets ready (download, decode, load the model), then the text is written
            const w = data.workers.find((x) => x.name === a.worker);
            const prep = !a.stalled && a.progressSec === 0 && (w?.state === 'prepare' || a.words === 0);
            const done = pct(a.progressSec, a.durationSec);
            const sp = speedOf(a);
            // how long the rest of this episode takes at the pace so far
            const left = sp && a.progressSec > 30 ? (a.durationSec - a.progressSec) / sp : null;
            return (
            <div key={a.episodeId} className="space-y-2.5">
              <button className="row-item" onClick={() => setOpen({ id: a.episodeId })}>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-white truncate">{a.title}</div>
                  <div className="text-xs text-gray-400 truncate">{[a.show, a.model, a.worker].filter(Boolean).join(' · ')}</div>
                  {/* blue while it gets ready (no percentage yet), red once the text is being written */}
                  <Meter pct={prep ? 100 : done} tone={a.stalled ? 'gray' : prep ? 'blue' : data.paused ? 'yellow' : 'red'} className={cx('mt-1.5', prep && 'animate-pulse')} />
                </div>
                <div className="text-sm font-bold text-white tabular-nums flex-shrink-0">{prep ? 'príprava' : `${done} %`}</div>
              </button>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <Tile label="Fáza" value={prep ? 'Príprava' : `Prepis ${done} %`} sub={prep ? 'sťahuje zvuk a načítava model' : `${hms(a.progressSec)} z ${hms(a.durationSec)}`} tone={prep ? 'blue' : 'white'} />
                <Tile label="Zostáva" value={a.stalled ? '—' : left != null ? `~ ${span(left)}` : 'počíta sa…'} sub={a.stalled ? 'worker neodpovedá' : data.paused ? 'pozastavené' : undefined} tone={a.stalled ? 'red' : 'white'} />
                <Tile label="Rýchlosť" value={speedText(speedOf(a))} sub={`pracuje ${hms(a.workSec)}`} />
                <Tile label="Reč" value={a.progressSec ? `${pct(a.speechSec, a.progressSec)} %` : '—'} sub={`${a.words.toLocaleString('sk-SK')} slov`} />
              </div>
              {a.last.length > 0 && (
                <div className="bg-gray-900/60 rounded-lg p-2.5 space-y-1">
                  {a.last.map((s, i) => (
                    <div key={s.startMs} className={cx('flex gap-2 text-sm', i === a.last.length - 1 ? 'text-white' : 'text-gray-400')}>
                      <span className="w-12 flex-shrink-0 text-[11px] pt-0.5 tabular-nums text-gray-500">{clockMs(s.startMs)}</span><span className="min-w-0">{s.text}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            );
          }) : <Empty>{data.paused ? 'Pozastavené. Stlač Spustiť a worker si vezme prvú epizódu z fronty.' : worker?.online ? 'Worker si o chvíľu vezme ďalšiu epizódu.' : 'Čaká sa na worker (kontajner transcribe).'}</Empty>}
        </Card>

        <Card title={`Fronta (${waiting.length})`} hint="Vždy je v nej aspoň jedna ďalšia epizóda: keď ostane len tá rozrobená, pridá sa najnovšia neprepísaná. Poradie zmeníš ťahaním.">
          {waiting.length ? (
            <div className="space-y-1.5">
              {waiting.map((x, i) => (
                <div key={x.episodeId} draggable={can} onDragStart={() => setDrag(x.episodeId)} onDragEnd={() => setDrag(null)}
                  onDragOver={(ev) => { if (drag && drag !== x.episodeId) ev.preventDefault(); }}
                  onDrop={(ev) => { ev.preventDefault(); if (drag && drag !== x.episodeId) move(drag, i); setDrag(null); }}
                  className={cx('row-static', drag === x.episodeId && 'opacity-40')}>
                  {can && <FontAwesomeIcon icon={faGripVertical} className="text-gray-500 text-xs cursor-grab flex-shrink-0" />}
                  <div className="text-xs font-bold text-gray-400 w-5 flex-shrink-0 tabular-nums">{i + 1}</div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-white truncate">{x.title}</div>
                    <div className="text-xs text-gray-400 truncate">{[x.show, hms(x.durationSec), x.auto ? 'pridané automaticky' : x.addedBy ? `pridal ${x.addedBy}` : null].filter(Boolean).join(' · ')}</div>
                  </div>
                  {can && (
                    <div className="flex items-center flex-shrink-0">
                      <button className="btn-ghost" disabled={i === 0} title="Vyššie" onClick={() => move(x.episodeId, i - 1)}><FontAwesomeIcon icon={faArrowUp} /></button>
                      <button className="btn-ghost" disabled={i === waiting.length - 1} title="Nižšie" onClick={() => move(x.episodeId, i + 1)}><FontAwesomeIcon icon={faArrowDown} /></button>
                      <button className="btn-ghost hover:!text-red-400" title="Odobrať z fronty" onClick={() => act({ action: 'remove', episodeId: x.episodeId })}><FontAwesomeIcon icon={faTrash} /></button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : <Empty>{stats.episodes ? 'Fronta je prázdna: celý archív je prepísaný.' : 'Archív sa ešte nenačítal z CMS.'}</Empty>}
        </Card>
      </div>

      <Card flush title={(
        <Segmented value={tab} onChange={(t) => { setTab(t); setQ(''); }} options={[
          { value: 'archive', label: `Archív (${stats.episodes})` }, { value: 'search', label: 'Hľadať v prepisoch' },
        ]} />
      )} actions={(
        <>
          {tab === 'archive' && can && stats.failed > 0 && <button className="btn" title="Zabudne neúspešné pokusy, epizódy sa prepíšu znova" onClick={() => act({ action: 'retryFailed' }, 'Chyby sa skúsia znova')}><FontAwesomeIcon icon={faRotateRight} />Skúsiť chyby znova ({stats.failed})</button>}
          {tab === 'archive' && <Segmented value={filter} onChange={setFilter} options={[{ value: 'all', label: 'Všetko' }, { value: 'done', label: 'Hotové' }, { value: 'todo', label: 'Čaká' }, { value: 'failed', label: 'Chyby' }]} />}
          {<SearchBox value={q} onChange={setQ} placeholder={tab === 'search' ? 'Slová z vety, napr. „pivo internát“' : 'Epizóda alebo relácia'} className="!py-1 w-64 max-w-full text-xs" autoFocus={tab === 'search'} />}
        </>
      )}>
        {tab === 'archive' && (
          <DataTable rows={rows} columns={columns} rowKey={(e) => e.id} onRow={(e) => setOpen({ id: e.id })} pageSize={60}
            empty={stats.episodes ? 'Nič nezodpovedá filtru.' : 'V CMS sa nenašli epizódy s audiom.'} />
        )}
        {tab === 'search' && (
          hits === null ? <Empty>Napíš aspoň dve písmená. Hľadá sa vo všetkých hotových prepisoch, bez ohľadu na diakritiku.</Empty> : hits.length ? (
            <div className="p-3 space-y-1.5">
              {hits.map((h) => (
                <button key={`${h.episodeId}-${h.idx}`} className="row-item !items-start" onClick={() => setOpen({ id: h.episodeId, atMs: h.startMs })}>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-white">{h.text}</div>
                    <div className="text-xs text-gray-400 truncate mt-0.5">{[h.show, h.title, dayOf(h.date)].filter(Boolean).join(' · ')}</div>
                  </div>
                  <div className="text-xs text-gray-400 tabular-nums flex-shrink-0">{clockMs(h.startMs)}</div>
                </button>
              ))}
            </div>
          ) : <Empty>Nič sa nenašlo.</Empty>
        )}
      </Card>

      {open && <TranscriptDrawer key={`${open.id}-${open.atMs ?? ''}`} episodeId={open.id} atMs={open.atMs} onClose={() => { setOpen(null); load(false); }} />}
    </>
  );
}
