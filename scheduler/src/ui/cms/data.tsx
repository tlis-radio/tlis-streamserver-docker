'use client';
// What the CMS statistics screens share: the service, the bulk download (kept for a few minutes so moving between
// screens does not fetch every listening session again), per-show numbers, the period picker and formatters.
import { useEffect, useState } from 'react';
import { Pills } from '../kit';
import { cms } from './client';
import { estimateEpisodeDurationSeconds } from './metrics';
import { type TimeFilter } from './period';
import { DashboardService } from './service';
import type { Episode, ListeningSession, ListeningSessionStream, Show } from './types';

export const service = new DashboardService(cms);

export interface Bulk { shows: Show[]; episodes: Episode[]; listeningSessions: ListeningSession[]; listeningSessionsStream: ListeningSessionStream[] }

const KEEP = 5 * 60_000;
let bulk: { at: number; data: Promise<Bulk> } | null = null;
let progress = { pct: 0, text: '' };
const watchers = new Set<() => void>();

function loadBulk(): Promise<Bulk> {
  if (bulk && Date.now() - bulk.at < KEEP) return bulk.data;
  progress = { pct: 0, text: 'Načítavam relácie a epizódy…' };
  const data = service.getAllDashboardDataWithProgress((pct, text) => {
    progress = { pct, text: text.replace('Fetching shows and episodes...', 'Načítavam relácie a epizódy…').replace('Counting sessions...', 'Počítam počúvania…').replace(/Loading data\.\.\. \((\d+) records\)/, 'Načítavam počúvania… ($1)').replace('Processing complete', 'Hotovo') };
    watchers.forEach((f) => f());
  });
  bulk = { at: Date.now(), data };
  // the service answers with empty lists when the CMS fails: do not keep that
  data.then((d) => { if (!d.shows.length && bulk?.data === data) bulk = null; });
  return data;
}

/** Shows, published episodes and every listening session (archive + live). */
export function useBulk() {
  const [data, setData] = useState<Bulk | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    let off = false;
    const f = () => tick((n) => n + 1);
    watchers.add(f);
    loadBulk().then((d) => { if (!off) setData(d); });
    return () => { off = true; watchers.delete(f); };
  }, []);
  return { data, progress: progress.pct, message: progress.text };
}

export type Share = { id: number; episode: { id: number; Title?: string; Cover?: string } | null; name: string; date_created: string };
let shares: { at: number; data: Promise<Share[]> } | null = null;
export function useShares() {
  const [list, setList] = useState<Share[] | null>(null);
  useEffect(() => {
    let off = false;
    if (!shares || Date.now() - shares.at > KEEP) shares = { at: Date.now(), data: service.getAllTrackShares() as unknown as Promise<Share[]> };
    shares.data.then((d) => { if (!off) setList(d); });
    return () => { off = true; };
  }, []);
  return list;
}

// ---------- per-show numbers ----------

export interface ShowStat {
  show: Show; episodes: Episode[];
  /** qualified listens (metrics.ts), archive + live */
  listens: number;
  /** distinct listeners who started any episode */
  listeners: number;
  /** average share of an episode listened to, in percent; null without sessions */
  retention: number | null; liveRetention: number | null;
  archiveSessions: number; liveSessions: number;
  watchSeconds: number;
  lastDate: string | null;
}

/**
 * One pass over the sessions for every show at once. Same rules as the single-purpose functions in service.ts
 * (listens by last activity, listeners and retention by first play), except that a live session without an episode
 * is not guessed from its time.
 */
export function showStats(data: Bulk, period: TimeFilter): ShowStat[] {
  const { episodesByShowId, showByEpisodeId } = service.buildShowEpisodeIndex(data.shows, data.episodes);
  const cutoff = service.getCutoffDate(period);
  const listens = service.getQualifiedListenCounts(data, period);
  const duration = new Map(data.episodes.map((e) => [String(e.id), estimateEpisodeDurationSeconds(e) || 3600]));
  const acc = new Map<number, { ids: Set<string>; aP: number; aN: number; lP: number; lN: number; sec: number }>();
  const add = (list: (ListeningSession | ListeningSessionStream)[], live: boolean) => {
    for (const s of list) {
      const show = showByEpisodeId.get(String(s.episode_id));
      if (!show || (cutoff && new Date(s.date_created) < cutoff)) continue;
      let a = acc.get(show.id);
      if (!a) acc.set(show.id, a = { ids: new Set(), aP: 0, aN: 0, lP: 0, lN: 0, sec: 0 });
      const { progress: p, duration: sec } = service.calculateListeningDuration(s.segments || [], duration.get(String(s.episode_id)) ?? 3600);
      a.ids.add(s.session_id);
      a.sec += sec;
      if (live) { a.lP += p; a.lN++; } else { a.aP += p; a.aN++; }
    }
  };
  add(data.listeningSessions, false);
  add(data.listeningSessionsStream, true);
  const now = Date.now();
  return data.shows.map((show) => {
    const episodes = episodesByShowId.get(show.id) ?? [];
    const a = acc.get(show.id);
    const aired = episodes.filter((e) => e.Date && new Date(e.Date).getTime() <= now).map((e) => e.Date).sort();
    return {
      show, episodes,
      listens: episodes.reduce((n, e) => n + (listens.get(String(e.id)) ?? 0), 0),
      listeners: a?.ids.size ?? 0,
      retention: a?.aN ? a.aP / a.aN : null, liveRetention: a?.lN ? a.lP / a.lN : null,
      archiveSessions: a?.aN ?? 0, liveSessions: a?.lN ?? 0,
      watchSeconds: a?.sec ?? 0,
      lastDate: aired[aired.length - 1] ?? null,
    };
  });
}

// ---------- period ----------

const SHORT: { value: TimeFilter; label: string }[] = [
  { value: '7d', label: '7 dní' }, { value: '1m', label: 'Mesiac' }, { value: '3m', label: '3 mes.' },
  { value: '6m', label: '6 mes.' }, { value: '12m', label: 'Rok' }, { value: 'all', label: 'Všetko' },
];
/** The period every statistics screen shares (see period.ts). */
export const PeriodPills = ({ value, onChange }: { value: TimeFilter; onChange: (v: TimeFilter) => void }) => <Pills value={value} options={SHORT} onChange={onChange} />;

// ---------- formatting ----------

export const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString('sk-SK') : '—');
export const dayTime = (d: string) => new Date(d).toLocaleString('sk-SK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const pct = (v: number | null | undefined) => (v == null ? '—' : `${v.toFixed(0)} %`);
export function watchTime(sec: number) {
  if (sec < 60) return '0 min';
  return sec >= 3600 ? `${(sec / 3600).toFixed(1)} h` : `${Math.round(sec / 60)} min`;
}
export function hms(sec: number) {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  return h ? `${h} h ${m} m` : m ? `${m} m ${s} s` : `${s} s`;
}
export const LISTEN_RULE = 'Vypočutie = aspoň 5 minút prehraných (alebo tretina kratšej epizódy).';
