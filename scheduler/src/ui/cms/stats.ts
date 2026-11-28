// Per-show numbers, computed the same way in the browser (data.tsx) and on the server (lib/cmsStats.ts, for agents).
import { estimateEpisodeDurationSeconds } from './metrics';
import type { DashboardService } from './service';
import type { Episode, ListeningSession, ListeningSessionStream, Show } from './types';

export interface Bulk { shows: Show[]; episodes: Episode[]; listeningSessions: ListeningSession[]; listeningSessionsStream: ListeningSessionStream[] }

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
export function showStatsWith(service: DashboardService, data: Bulk, period: string): ShowStat[] {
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

