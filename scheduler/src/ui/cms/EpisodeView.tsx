'use client';
// One episode: listens, engagement over time, where listeners drop off, and each listener.
import { useEffect, useMemo, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faClosedCaptioning } from '@fortawesome/free-solid-svg-icons';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AudioPlayer, Badge, Card, Cover, Empty, Loading, Meter, PageBar, Stat, Stats, chart } from '../kit';
import { useNav } from '../nav';
import { asset } from './client';
import { LISTEN_RULE, PeriodPills, day, dayTime, hms, service } from './data';
import { countQualifiedListensForEpisode } from './metrics';
import { useDashboardPeriod } from './period';
import type { Episode, EpisodeAnalytics, ListenerSessionDisplay } from './types';
import UserModal from './UserModal';
import { TranscriptDrawer } from '../TranscriptPanel';

type Point = { time: string; retention: number };
const clockOf = (sec: number) => `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

export default function EpisodeView({ slug, episodeId }: { slug: string; episodeId: number }) {
  const nav = useNav();
  const [period, setPeriod] = useDashboardPeriod();
  const [episode, setEpisode] = useState<Episode | null | undefined>(undefined);
  const [showTitle, setShowTitle] = useState(slug);
  const [analytics, setAnalytics] = useState<EpisodeAnalytics | null>(null);
  const [listeners, setListeners] = useState<ListenerSessionDisplay[]>([]);
  const [retention, setRetention] = useState<Point[]>([]);
  const [liveRetention, setLiveRetention] = useState<Point[]>([]);
  const [length, setLength] = useState(3600);
  const [open, setOpen] = useState<string | null>(null);
  const [others, setOthers] = useState(new Map<string, { otherEpisodes: number; meanProgress: number }>());
  const [shown, setShown] = useState(40);
  const [transcript, setTranscript] = useState(false);

  useEffect(() => { service.getShowBySlug(slug).then((s) => { if (s) setShowTitle(s.Title); }); }, [slug]);

  useEffect(() => {
    let off = false;
    Promise.all([service.getEpisodeById(episodeId), service.getEpisodeAnalytics(episodeId)]).then(async ([ep, an]) => {
      if (off) return;
      if (!ep) return setEpisode(null);
      // the real length, read from the audio file in the browser
      const sec = ep.Audio ? await service.getAudioDuration(ep.Audio.id) : 3600;
      if (off) return;
      setLength(sec);
      setAnalytics(an);
      if (an) {
        // rows that a tracking race split in two are merged, so each listener shows one completion
        const all = service.mergeDuplicateSessions([
          ...an.listeningSessions.map((s) => ({ ...s, type: 'Archive' as const })),
          ...an.listeningSessionsStream.map((s) => ({ ...s, type: 'Stream' as const })),
        ]);
        setListeners(all.map((s) => ({ id: s.id, sessionId: s.session_id, startedAt: s.date_created, type: s.type, ...service.calculateListeningDuration(s.segments || [], sec) }))
          .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()));
        setRetention(service.calculateRetentionData(an.listeningSessions, sec).map((p, i) => ({ ...p, time: clockOf(i * 15) })));
        // live: the clock time it aired at
        setLiveRetention(service.calculateStreamRetentionData(an.listeningSessionsStream, sec).map((p, i) => {
          if (!ep.Date) return { ...p, time: clockOf(i * 15) };
          const d = new Date(ep.Date);
          d.setSeconds(d.getSeconds() + i * 15);
          return { ...p, time: d.toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) };
        }));
      }
      setEpisode(ep);
    });
    return () => { off = true; };
  }, [episodeId]);

  // for the listeners on screen: how many other episodes they heard and their average completion
  useEffect(() => {
    const ids = [...new Set(listeners.slice(0, shown).map((l) => l.sessionId))].filter((id) => !others.has(id));
    if (!ids.length) return;
    let off = false;
    const lengths = new Map<string, number>([[String(episodeId), length]]);
    const lengthOf = async (ep: string) => {
      if (!lengths.has(ep)) {
        const e = await service.getEpisodeById(parseInt(ep)).catch(() => null);
        lengths.set(ep, e?.Audio?.id ? await service.getAudioDuration(e.Audio.id) : 3600);
      }
      return lengths.get(ep)!;
    };
    Promise.all(ids.map(async (sid) => {
      const merged = service.mergeDuplicateSessions(await service.getUserListeningSessions(sid));
      const eps = new Set<string>();
      let total = 0;
      for (const s of merged) {
        const ep = s.episode_id || s.asset_id;
        if (!ep) continue;
        eps.add(String(ep));
        total += service.calculateListeningDuration(s.segments || [], await lengthOf(String(ep))).progress;
      }
      eps.delete(String(episodeId));
      return [sid, { otherEpisodes: eps.size, meanProgress: merged.length ? total / merged.length : 0 }] as const;
    })).then((res) => { if (!off) setOthers((m) => new Map([...m, ...res])); });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listeners, shown, episodeId, length]);

  const engagement = useMemo(() => {
    if (!analytics) return [];
    const map = new Map<string, { timestamp: string; views: number; shares: number }>();
    const hour = (t: string) => { const d = new Date(t); d.setMinutes(0, 0, 0); return d.toISOString(); };
    const add = (t: string, k: 'views' | 'shares') => { const key = hour(t); const e = map.get(key) ?? { timestamp: key, views: 0, shares: 0 }; e[k]++; map.set(key, e); };
    analytics.trackViews.forEach((v) => add(v.date_created, 'views'));
    analytics.trackShares.forEach((v) => add(v.date_created, 'shares'));
    return [...map.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  }, [analytics]);

  // total = archive + live, on the same qualified-listen rule and period as every other screen
  const listens = useMemo(() => {
    if (!analytics) return { total: 0, archive: 0, live: 0 };
    const since = service.getCutoffDate(period);
    const archive = countQualifiedListensForEpisode(analytics.listeningSessions, episode, since);
    const live = countQualifiedListensForEpisode(analytics.listeningSessionsStream, episode, since);
    return { total: archive + live, archive, live };
  }, [analytics, episode, period]);

  const starts = analytics ? analytics.listeningSessions.length + analytics.listeningSessionsStream.length : 0;
  const curve = (data: Point[], color: string, name: string) => (
    <ResponsiveContainer width="100%" height={230}>
      <LineChart data={data}>
        <CartesianGrid {...chart.grid} />
        <XAxis dataKey="time" {...chart.axis} minTickGap={50} />
        <YAxis {...chart.axis} domain={[0, 100]} width={32} />
        <Tooltip {...chart.tooltip} formatter={(v) => [`${v ?? 0} %`, 'Udržanie']} />
        <Line type="monotone" dataKey="retention" stroke={color} name={name} strokeWidth={2} dot={false} />
      </LineChart>
    </ResponsiveContainer>
  );

  return (
    <>
      <PageBar crumbs={[{ label: 'Relácie', go: () => nav.go({ view: 'shows' }) }, { label: showTitle, go: () => nav.go({ view: 'show', slug }) }, { label: episode?.Title ?? '…' }]}>
        {episode?.Audio && <button className="pill" onClick={() => setTranscript(true)} title="Prepis reči na text, highlighty a titulky"><FontAwesomeIcon icon={faClosedCaptioning} className="mr-1.5" />Prepis</button>}
        <PeriodPills value={period} onChange={setPeriod} />
      </PageBar>
      {episode === undefined ? <Loading text="Načítavam analytiku…" /> : !episode || !analytics ? <Card><Empty>Epizóda nebola nájdená.</Empty></Card> : (
        <>
          <div className="card flex gap-3 mb-3">
            <Cover src={asset(episode.Cover)} alt={episode.Title} size="lg" />
            <div className="flex-1 min-w-0">
              <h2 className="text-base font-bold text-white truncate">{episode.Title}</h2>
              <div className="text-gray-400 text-xs mb-2">{day(episode.Date)} · {hms(length)}</div>
              {episode.Audio && (
                <AudioPlayer src={asset(episode.Audio.id) ?? ''} onDuration={setLength} />
              )}
            </div>
          </div>

          <Stats>
            <Stat label="Vypočutia" tone="blue" value={listens.total} sub={`${starts} spustení celkovo`}
              onClick={() => nav.go({ view: 'audience', params: { show: slug, episode: String(episodeId) } })} />
            <Stat label="Z archívu" tone="yellow" value={listens.archive} sub={`${analytics.listeningSessions.length} spustení`} />
            <Stat label="Naživo" tone="orange" value={listens.live} sub={`${analytics.listeningSessionsStream.length} spustení`} />
            <Stat label="Zdieľania" tone="purple" value={analytics.trackShares.length} />
          </Stats>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 mb-3 items-start">
            <Card title="Zapojenie v čase">
              {engagement.length ? (
                <ResponsiveContainer width="100%" height={230}>
                  <LineChart data={engagement}>
                    <CartesianGrid {...chart.grid} />
                    <XAxis dataKey="timestamp" {...chart.axis} tickFormatter={dayTime} minTickGap={50} />
                    <YAxis {...chart.axis} allowDecimals={false} width={32} />
                    <Tooltip {...chart.tooltip} labelFormatter={(v) => dayTime(String(v))} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {episode.Date && <ReferenceLine x={new Date(episode.Date).toISOString()} stroke={chart.color.red} strokeDasharray="5 5" />}
                    <Line type="monotone" dataKey="views" stroke={chart.color.blue} name="Zobrazenia" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="shares" stroke={chart.color.purple} name="Zdieľania" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              ) : <Empty />}
            </Card>
            <Card title="Udržanie poslucháčov (archív)">
              {retention.length ? curve(retention, chart.color.amber, 'Archív') : <Empty>Z archívu ešte nikto nepočúval.</Empty>}
            </Card>
            {liveRetention.length > 0 && (
              <Card title="Udržanie vysielania (naživo)">
                {curve(liveRetention, chart.color.red, 'Naživo')}
              </Card>
            )}
          </div>

          <Card title={`Jednotliví poslucháči (${listeners.length})`}>
            {listeners.length ? (
              <>
                <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-1.5">
                  {listeners.slice(0, shown).map((l) => (
                    <button key={l.id} onClick={() => setOpen(l.sessionId)} className="row-item !items-start !gap-2 flex-col">
                      <div className="flex items-center gap-2 w-full">
                        <Badge tone={l.type === 'Stream' ? 'red' : 'yellow'}>{l.type === 'Stream' ? 'naživo' : 'archív'}</Badge>
                        <span className="text-xs text-white truncate">{dayTime(l.startedAt)}</span>
                        <span className="ml-auto text-xs font-semibold text-white tabular-nums">{hms(l.duration)}</span>
                        <span className="text-[11px] text-gray-400 tabular-nums w-10 text-right">{l.progress.toFixed(0)} %</span>
                      </div>
                      <Meter pct={l.progress} tone={l.type === 'Stream' ? 'red' : 'yellow'} />
                      {others.has(l.sessionId) && (
                        <div className="text-[11px] text-gray-400">{others.get(l.sessionId)!.otherEpisodes} ďalších epizód · priemerne {others.get(l.sessionId)!.meanProgress.toFixed(0)} % dopočuté</div>
                      )}
                    </button>
                  ))}
                </div>
                {shown < listeners.length && <div className="text-center pt-2"><button className="btn-ghost" onClick={() => setShown(shown + 40)}>Zobraziť ďalších ({listeners.length - shown})</button></div>}
              </>
            ) : <Empty>Zatiaľ nikto nepočúval.</Empty>}
          </Card>
        </>
      )}
      {open && <UserModal sessionId={open} onClose={() => setOpen(null)} />}
      {transcript && <TranscriptDrawer episodeId={String(episodeId)} onClose={() => setTranscript(false)} />}
    </>
  );
}
