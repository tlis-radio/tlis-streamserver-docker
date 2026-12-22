'use client';
// Záznamy: one day of the stream. The hourly recordings (main mountpoint, kept a few days) with a player, and the
// history of what played (every item the curator handed out that really went on air, plus live studio sessions,
// kept for good). Clicking a history row plays the recording from that moment.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBell, faChevronLeft, faChevronRight, faDownload, faMicrophone, faMusic, faPause, faPlay } from '@fortawesome/free-solid-svg-icons';
import { api, dur } from './api';
import { DateField, Select, ymd } from './controls';
import { FilterBar } from './kit';
import { useNav } from './nav';

interface Recording { name: string; start: number; end: number; bytes: number; growing: boolean; url: string }
interface Item { id: number; at: number; kind: 'song' | 'jingle' | 'start_jingle' | 'end_jingle' | 'teaser_jingle' | 'teaser'; durationSec: number; title: string; artist: string | null; segment: string | null; color: string | null }
interface Live { id: number; input: 'studio' | 'extra'; start: number; end: number; running: boolean }
interface Day { day: number; keepDays: number; recordings: Recording[]; items: Item[]; live: Live[] }

type Row = { at: number; key: string; item?: Item; live?: Live };

const hms = (t: number) => new Date(t).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const hm = (t: number) => new Date(t).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' });
const dm = (t: number) => new Date(t).toLocaleDateString('sk-SK', { day: 'numeric', month: 'numeric' });
const shift =(day: string, n: number) => { const [y, m, d] = day.split('-').map(Number); return ymd(new Date(y, m - 1, d + n)); };

export default function ReplayView() {
  const nav = useNav();
  const [day, setDay] = useState(() => ymd(new Date()));
  const [stream, setStream] = useState(() => nav.streams.find((s) => s.isMain)?.name ?? nav.streams[0]?.name ?? 'tlis');
  const [data, setData] = useState<Day | null>(null);
  const [err, setErr] = useState('');

  // player: one <audio> for the whole view
  const audio = useRef<HTMLAudioElement | null>(null);
  const [rec, setRec] = useState<Recording | null>(null);
  const [pos, setPos] = useState(0); // seconds into rec
  const [playing, setPlaying] = useState(false);

  const load = useCallback(() => api<Day>(`/api/replay?day=${day}&stream=${encodeURIComponent(stream)}`)
    .then((d) => { setData(d); setErr(''); }).catch((e) => setErr(e.message)), [day, stream]);
  useEffect(() => { load(); const id = setInterval(load, 60_000); return () => clearInterval(id); }, [load]);

  const recordings = useMemo(() => data?.recordings ?? [], [data]);
  // the day's list can start with the tail of the previous day's last hour: group by the local date each one started
  const byDate = useMemo(() => {
    const m = new Map<string, Recording[]>();
    for (const r of recordings) { const k = ymd(new Date(r.start)); (m.get(k) ?? m.set(k, []).get(k)!).push(r); }
    return [...m.entries()];
  }, [recordings]);
  const recAt = useCallback((t: number) => recordings.find((r) => r.start <= t && t < r.end) ?? null, [recordings]);

  const playFrom = useCallback((r: Recording, offsetSec: number) => {
    const a = audio.current ?? (audio.current = new Audio());
    if (rec?.name !== r.name || !a.src) { a.src = r.url; a.load(); }
    setRec(r);
    const go = () => { a.currentTime = Math.max(0, offsetSec); a.play().catch(() => setPlaying(false)); };
    if (a.readyState >= 1 && rec?.name === r.name) go(); else a.addEventListener('loadedmetadata', go, { once: true });
  }, [rec]);

  // wire the audio element's events (re-bound when the recording list changes, for auto-advance)
  useEffect(() => {
    const a = audio.current ?? (audio.current = new Audio());
    a.preload = 'metadata';
    const time = () => setPos(a.currentTime);
    const on = () => setPlaying(true);
    const off = () => setPlaying(false);
    const ended = () => {
      setPlaying(false);
      const i = rec ? recordings.findIndex((r) => r.name === rec.name) : -1;
      if (i >= 0 && recordings[i + 1]) playFrom(recordings[i + 1], 0); // continue into the next hour
    };
    a.addEventListener('timeupdate', time); a.addEventListener('play', on); a.addEventListener('pause', off); a.addEventListener('ended', ended);
    return () => { a.removeEventListener('timeupdate', time); a.removeEventListener('play', on); a.removeEventListener('pause', off); a.removeEventListener('ended', ended); };
  }, [recordings, rec, playFrom]);
  useEffect(() => () => { audio.current?.pause(); }, []);

  const toggle = () => { const a = audio.current; if (!a || !rec) return; if (a.paused) a.play().catch(() => {}); else a.pause(); };
  const recLen = rec ? (rec.end - rec.start) / 1000 : 0;
  const now = rec && (playing || pos > 0) ? rec.start + pos * 1000 : null; // the moment being listened to

  const rows: Row[] = useMemo(() => [
    ...(data?.items ?? []).map((i) => ({ at: i.at, key: `i${i.id}`, item: i })),
    ...(data?.live ?? []).map((l) => ({ at: l.start, key: `l${l.id}`, live: l })),
  ].sort((a, b) => b.at - a.at), [data]); // newest first
  const current = now == null ? -1 : rows.findIndex((r) => r.at <= now); // the last thing that started before `now`

  const isMain = nav.streams.find((s) => s.name === stream)?.isMain ?? false;
  const songs = data?.items.filter((i) => i.kind === 'song').length ?? 0;

  return (
    <>
      <FilterBar title="Záznamy">
        {nav.streams.length > 1 && (
          <Select small value={stream} onChange={(v) => setStream(v)} options={nav.streams.map((s) => ({ value: s.name, label: `/${s.name}.mp3` }))} />
        )}
        <button className="pill" onClick={() => setDay(shift(day, -1))} title="Predchádzajúci deň"><FontAwesomeIcon icon={faChevronLeft} /></button>
        <DateField value={day} onChange={(v) => v && setDay(v)} />
        <button className="pill" onClick={() => setDay(shift(day, 1))} disabled={day >= ymd(new Date())} title="Nasledujúci deň"><FontAwesomeIcon icon={faChevronRight} /></button>
        {day !== ymd(new Date()) && <button className="pill" onClick={() => setDay(ymd(new Date()))}>Dnes</button>}
      </FilterBar>
      {err && <div className="bg-red-900/50 px-3 py-2 text-sm text-red-200 border-b border-gray-700">{err}</div>}

      <div className="card mb-3">
        <h2 className="card-title">Nahrávky</h2>
        <div className="card-hint">
          {isMain
            ? `Celé vysielanie po hodinách, uchovávané ${data?.keepDays ?? '…'} dni. História nižšie ostáva natrvalo.`
            : 'Nahráva sa len hlavný mountpoint. História nižšie je dostupná.'}
        </div>
        {recordings.length ? (
          <div className="space-y-2">
            {byDate.map(([date, list]) => (
              <div key={date} className="flex items-start gap-3">
                <div className="w-14 flex-shrink-0 pt-1.5 text-xs text-gray-400 tabular-nums">{dm(list[0].start)}</div>
                <div className="flex flex-wrap gap-1.5">
                  {list.map((r) => (
                    <button key={r.name} className={rec?.name === r.name ? 'pill-on' : 'pill'} onClick={() => playFrom(r, 0)} title={`${hms(r.start)} – ${hms(r.end)}`}>
                      {hm(r.start)}{r.growing && <span className="ml-1 text-red-300">●</span>}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : <div className="empty">{isMain ? 'Pre tento deň nie sú nahrávky.' : 'Žiadne nahrávky.'}</div>}

        {rec && (
          <div className="flex items-center gap-3 mt-3 p-3 bg-gray-900/60 rounded-lg">
            <button onClick={toggle} title={playing ? 'Pauza' : 'Prehrať'}
              className="w-9 h-9 flex-shrink-0 rounded-full flex items-center justify-center bg-red-600 hover:bg-red-700 text-white text-xs">
              <FontAwesomeIcon icon={playing ? faPause : faPlay} className={playing ? '' : 'ml-0.5'} />
            </button>
            <div className="flex-1 min-w-0">
              <div className="flex justify-between text-xs text-gray-400 mb-1.5">
                <span className="text-white font-medium tabular-nums">{now ? hms(now) : hms(rec.start)}</span>
                <span className="tabular-nums">{hm(rec.start)} – {hm(rec.end)}</span>
              </div>
              <div className="h-1.5 bg-gray-700 rounded cursor-pointer" onClick={(e) => {
                const b = e.currentTarget.getBoundingClientRect();
                playFrom(rec, ((e.clientX - b.left) / b.width) * recLen);
              }}>
                <div className="h-1.5 bg-red-500 rounded" style={{ width: `${recLen ? Math.min(100, (pos / recLen) * 100) : 0}%` }} />
              </div>
            </div>
            <a href={`${rec.url}${rec.url.includes('?') ? '&' : '?'}download=1`} download={rec.name}
              title={rec.growing ? 'Stiahnuť (nahrávka ešte beží, stiahne sa doterajšia časť)' : 'Stiahnuť nahrávku'}
              className="w-9 h-9 flex-shrink-0 rounded-full flex items-center justify-center bg-gray-700 hover:bg-gray-600 text-white text-xs">
              <FontAwesomeIcon icon={faDownload} />
            </a>
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="card-title">Čo hralo</h2>
        <div className="card-hint">{songs} skladieb. Klikni na riadok a nahrávka sa pustí od toho momentu.</div>
        {rows.length ? (
          <table className="table">
            <thead><tr><th className="w-20">Čas</th><th className="col-main">Skladba</th><th className="hidden md:table-cell">Blok</th><th className="w-16 text-right">Dĺžka</th></tr></thead>
            <tbody>
              {rows.map((r, i) => {
                const target = recAt(r.at);
                const active = i === current;
                return (
                  <tr key={r.key} onClick={target ? () => playFrom(target, (r.at - target.start) / 1000) : undefined}
                    className={`${target ? 'cursor-pointer' : ''} ${active ? '[&>td]:!bg-red-900/30' : ''}`}>
                    <td className="tabular-nums text-xs text-gray-400">{hms(r.at)}</td>
                    {r.live ? (
                      <>
                        <td colSpan={2}>
                          <span className="inline-flex items-center gap-2 text-red-300">
                            <FontAwesomeIcon icon={faMicrophone} className="w-3" />
                            Naživo {r.live.input === 'extra' ? 'mimo štúdia' : 'zo štúdia'} do {r.live.running ? 'teraz' : hm(r.live.end)}
                          </span>
                        </td>
                        <td className="text-right text-xs text-gray-400 tabular-nums">{dur(Math.round((r.live.end - r.live.start) / 1000))}</td>
                      </>
                    ) : r.item && (
                      <>
                        <td className="min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <FontAwesomeIcon icon={r.item.kind === 'song' ? faMusic : faBell} className={`w-3 flex-shrink-0 ${r.item.kind === 'song' ? 'text-gray-500' : 'text-yellow-500'}`} />
                            <span className={`truncate ${r.item.kind === 'song' ? 'text-white' : 'text-gray-400'}`}>{r.item.title}</span>
                            {r.item.artist && <span className="truncate text-gray-400 text-xs">{r.item.artist}</span>}
                          </div>
                        </td>
                        <td className="hidden md:table-cell">
                          {r.item.segment && (
                            <span className="inline-flex items-center gap-1.5 text-xs text-gray-300">
                              <span className="w-2 h-2 rounded-full" style={{ background: r.item.color ?? '#4b5563' }} />{r.item.segment}
                            </span>
                          )}
                        </td>
                        <td className="text-right text-xs text-gray-400 tabular-nums">{dur(r.item.durationSec)}</td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : <div className="empty">V tento deň nič nehralo.</div>}
      </div>
    </>
  );
}
