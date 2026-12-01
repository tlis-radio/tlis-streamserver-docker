// MCP tools that read what the screens show: one (or two) per menu entry, so an agent can see every number a person
// can. All read-only. Tools that read the website statistics need CMS_STATS_TOKEN (see cmsStats.ts).
//
// Words used the same way everywhere: a START (spustenie) is someone pressing play; a LISTEN (vypočutie) is a start
// that lasted at least 5 minutes, or a third of a shorter episode. Listeners are anonymous website session ids.
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { HttpError, type User } from './auth';
import { cmsBulk, cmsService, periodOf, perShow, PERIODS } from './cmsStats';
import { diagReport } from './diag';
import { hostResources, requestLog } from './infraFeed';
import { RANGES, webStats, type Range } from './webStats';
import { listWindows } from './live';
import { replayDay } from './replay';
import { stationStatus } from './station';
import { streamOf } from './streams';
import { EDGES, HOSTS, NODES, OTHERS } from '@/ui/infra';
import { countQualifiedListensForEpisode, estimateEpisodeDurationSeconds } from '@/ui/cms/metrics';
import type { ShowStat } from '@/ui/cms/stats';

type Json = Record<string, unknown>;
export interface Tool { name: string; description: string; inputSchema: Json; run: (u: User, a: Json) => unknown | Promise<unknown> }

const num = { type: 'integer' };
const period = { type: 'string', enum: [...PERIODS], description: 'How far back: 7d, 1m, 3m, 6m, 12m or all (default all).' };
const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : null);
const round = (v: number | null, d = 1) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
const limitOf = (v: unknown, def: number, max: number) => Math.max(1, Math.min(max, Number(v) || def));

const showOut = (s: ShowStat) => ({
  id: s.show.id, title: s.show.Title, slug: s.show.Slug, category: s.show.Filter, cast: (s.show.Cast ?? []).map((c) => c.Cast_id?.Name).filter(Boolean),
  episodes: s.episodes.length, starts: s.archiveSessions + s.liveSessions, listens: s.listens, listeners: s.listeners,
  retentionArchivePct: round(s.retention), retentionLivePct: round(s.liveRetention), listeningHours: round(s.watchSeconds / 3600), lastEpisode: s.lastDate,
});

export const STAT_TOOLS: Tool[] = [
  // ---------- Štúdio ----------
  {
    name: 'get_studio',
    description: 'Screen "Štúdio": is the studio live or is the automat playing, Icecast sources (listeners now, peak, bitrate, title), estimated outgoing bitrate, the last item sent to air, and whether tlis.sk answers.',
    inputSchema: { type: 'object', properties: {} },
    run: async () => {
      const s = await stationStatus();
      return {
        now: iso(s.now), live: s.live ? { input: s.live.input, since: iso(s.live.since) } : null,
        listenersNow: s.mounts.reduce((a, m) => a + m.listeners, 0),
        outgoingKbit: s.mounts.reduce((a, m) => a + m.listeners * (m.kbps ?? 0), 0),
        icecastError: s.icecastError, sources: s.mounts.map((m) => ({ ...m, since: iso(m.since) })),
        onAir: s.onAir.map((o) => ({ stream: o.stream, rule: o.rule?.ruleName ?? 'Default', until: iso(o.rule?.end) })),
        lastScheduled: s.lastScheduled && { ...s.lastScheduled, startedAt: iso(s.lastScheduled.startedAt) },
        website: { ...s.site, at: iso(s.site.at) },
      };
    },
  },

  // ---------- Stav systému ----------
  {
    name: 'get_system_status',
    description: 'Screen "Stav systému": what is wrong right now (issues), the curator containers (alive, memory, CPU, event-loop lag), every measured connection (requests today and per day, errors in 24 h, response times, top endpoints) and the busiest users.',
    inputSchema: { type: 'object', properties: {} },
    run: () => {
      const r = diagReport();
      return {
        now: iso(r.now), averagedOverDays: r.days, issues: r.issues,
        containers: r.containers.map((c) => ({ ...c, name: c.name === 'web' ? 'curator-app' : c.name === 'playout' ? 'curator-playout' : c.name, startedAt: iso(c.startedAt), lastSeen: iso(c.lastSeen) })),
        connections: r.links.map((l) => ({ ...l, last: iso(l.last) })),
        users: r.users,
      };
    },
  },
  {
    name: 'get_site_visits',
    description: 'The screen "Návštevnosť webu": what Umami measured on the public site tlis.sk for a period (range: ' + RANGES.join(' | ') + ', default 30d). Visitors, visits, page views, bounces and time against the period before; '
      + 'the curve by hour or day; visits by weekday (0 = Monday) and hour; top pages with bounce and time; entry and exit pages; referrers, channels, countries, cities, devices, browsers, systems; '
      + 'the events the site reports (play, search, clicks) and their most common values (what was played, searched, clicked); how long people listened (the player reports every 5 minutes); '
      + 'three funnels (home page to listening, show list to playing, programme to playing) as visitors per step; cohorts (people first seen in a week and how many came back in the weeks after, over the last 90 days); '
      + 'and the commonest paths through pages and events. A part Umami did not give is null. Kept for five minutes.',
    inputSchema: { type: 'object', properties: { range: { type: 'string', enum: [...RANGES] } } },
    run: async (_u, a) => {
      const range = String(a.range ?? '30d');
      if (!(RANGES as readonly string[]).includes(range)) throw new HttpError(400, `range: ${RANGES.join(' | ')}`);
      return webStats(range as Range);
    },
  },
  {
    name: 'get_infrastructure',
    description: 'The map on "Stav systému": where every TLIS service runs (host, Docker address, public address), what it does on its own, who talks to whom, plus every other resource Coolify runs on the host when that feed is configured. Note: "web" means the public site tlis.sk; the curator is "Kurátor app" and "Kurátor playout".',
    inputSchema: { type: 'object', properties: {} },
    run: async () => ({
      hosts: HOSTS,
      services: NODES.map(({ x: _x, y: _y, ...n }) => n),
      connections: EDGES,
      // Coolify resources; one whose name equals a service's `coolify` field is that service, the rest are other things on the host
      coolify: await hostResources(),
      otherKnown: OTHERS,
    }),
  },
  {
    name: 'get_request_log',
    description: 'Terminal tab "Naživo" on "Stav systému": the most recent requests both curator containers handled (in memory only, a few hundred per container). `out` = a call the curator made to Icecast or the CMS. Optional link filter and limit (default 100).',
    inputSchema: { type: 'object', properties: { link: { type: 'string', enum: ['liquidsoap', 'ui', 'website', 'agent', 'icecast', 'cms'] }, limit: num } },
    run: async (_u, a) => (await requestLog()).filter((e) => !a.link || e.link === a.link).slice(-limitOf(a.limit, 100, 800))
      .map((e) => ({ at: iso(e.at), container: e.container === 'web' ? 'curator-app' : `curator-${e.container}`, link: e.link, out: e.out, request: e.request, status: e.status, ms: e.ms, user: e.user })),
  },
  {
    name: 'get_errors',
    description: 'Terminal tab "Chyby" on "Stav systému": failures of the last 30 days, newest first; a repeating problem is one entry with a count. Pass details=true for stack traces.',
    inputSchema: { type: 'object', properties: { details: { type: 'boolean' }, limit: num } },
    run: (_u, a) => diagReport().problems.slice(0, limitOf(a.limit, 50, 50))
      .map((p) => ({ lastAt: iso(p.lastAt), firstAt: iso(p.firstAt), count: p.count, container: p.container, link: p.link, message: p.message, ...(a.details ? { detail: p.detail } : {}) })),
  },

  // ---------- Záznamy, Nastavenia ----------
  {
    name: 'get_play_history',
    description: 'Screen "Záznamy": what played on a day (songs, jingles, segments), the live studio sessions, and the hourly recordings kept for that day. day = YYYY-MM-DD (default today), stream = mountpoint name (default the main one).',
    inputSchema: { type: 'object', properties: { day: { type: 'string' }, stream: { type: 'string' } } },
    run: (_u, a) => {
      const stream = streamOf(a.stream as string | undefined);
      const st = db().select().from(schema.streams).where(eq(schema.streams.name, stream)).get();
      if (!st) throw new HttpError(404, `stream ${stream} not found`);
      const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(a.day ?? ''));
      const day = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
      day.setHours(0, 0, 0, 0);
      return replayDay(stream, day.getTime(), st.isMain);
    },
  },
  {
    name: 'get_broadcast_windows',
    description: 'From "Nastavenia": the hours the station is authorised to air shows. day is the ISO weekday (1 = Monday), minutes are counted from midnight. Advice only: the calendar flags shows placed outside.',
    inputSchema: { type: 'object', properties: {} },
    run: () => listWindows(),
  },

  // ---------- website statistics (CMS) ----------
  {
    name: 'get_show_stats',
    description: 'Screens "Štatistiky" and "Moje relácie": every show with episodes, starts, listens, distinct listeners, average share of an episode listened to (archive and live), listening hours and the last episode date, sorted by listens. mine=true keeps only shows the API key\'s owner is cast in.',
    inputSchema: { type: 'object', properties: { period, mine: { type: 'boolean' } } },
    run: async (u, a) => {
      let list = (await perShow(periodOf(a.period))).filter((s) => s.episodes.length > 0);
      if (a.mine) {
        const member = await cmsService().getMemberForUser(u.id);
        const cast = member?.Cast?.id;
        if (cast == null) throw new HttpError(404, 'Your login is not linked to a CMS member with a Cast, so there is no way to tell which shows are yours.');
        list = list.filter((s) => (s.show.Cast ?? []).some((c) => c.Cast_id?.id === cast));
      }
      return { period: periodOf(a.period), shows: list.sort((x, y) => y.listens - x.listens).map(showOut) };
    },
  },
  {
    name: 'get_radio_overview',
    description: 'Screen "Štatistiky", top part: new episodes, starts, listens, distinct listeners and shares in the period, the most listened episodes, and starts over time (archive vs live, per month).',
    inputSchema: { type: 'object', properties: { period, top: num } },
    run: async (_u, a) => {
      const p = periodOf(a.period), s = cmsService(), data = await cmsBulk();
      const cutoff = s.getCutoffDate(p), after = (d: string) => !cutoff || new Date(d) >= cutoff;
      const listens = s.getQualifiedListenCounts(data, p);
      const { showByEpisodeId } = s.buildShowEpisodeIndex(data.shows, data.episodes);
      const sessions = [...data.listeningSessions, ...data.listeningSessionsStream].filter((x) => after(x.date_created));
      const shares = (await s.getAllTrackShares()).filter((x) => after(x.date_created));
      const months = new Map<string, { month: string; archive: number; live: number }>();
      const bump = (d: string, k: 'archive' | 'live') => { const m = d.slice(0, 7); const b = months.get(m) ?? { month: m, archive: 0, live: 0 }; b[k]++; months.set(m, b); };
      data.listeningSessions.filter((x) => after(x.date_created)).forEach((x) => bump(x.date_created, 'archive'));
      data.listeningSessionsStream.filter((x) => after(x.date_created)).forEach((x) => bump(x.date_created, 'live'));
      return {
        period: p,
        newEpisodes: data.episodes.filter((e) => e.Date && after(e.Date) && new Date(e.Date).getTime() <= Date.now()).length,
        starts: sessions.length, listens: [...listens.values()].reduce((x, y) => x + y, 0),
        listeners: new Set(sessions.map((x) => x.session_id)).size, shares: shares.length,
        topEpisodes: data.episodes.map((e) => ({ id: e.id, title: e.Title, date: e.Date, show: showByEpisodeId.get(String(e.id))?.Title ?? null, listens: listens.get(String(e.id)) ?? 0 }))
          .filter((e) => e.listens > 0).sort((x, y) => y.listens - x.listens).slice(0, limitOf(a.top, 10, 50)),
        startsByMonth: [...months.values()].sort((x, y) => x.month.localeCompare(y.month)),
      };
    },
  },
  {
    name: 'list_shows',
    description: 'Screen "Relácie": every show in the CMS (id, title, slug, category active | archived | digital, number of episodes).',
    inputSchema: { type: 'object', properties: { category: { type: 'string', enum: ['active', 'archived', 'digital'] } } },
    run: async (_u, a) => (await cmsService().getAllShows()).filter((s) => !a.category || s.Filter === a.category)
      .map((s) => ({ id: s.id, title: s.Title, slug: s.Slug, category: s.Filter, episodes: s.Episodes?.length ?? 0 })),
  },
  {
    name: 'get_show',
    description: 'One show (by slug) with its published episodes and the listens of each in the period.',
    inputSchema: { type: 'object', properties: { slug: { type: 'string' }, period }, required: ['slug'] },
    run: async (_u, a) => {
      const s = cmsService(), show = await s.getShowBySlug(String(a.slug));
      if (!show) throw new HttpError(404, `show ${a.slug} not found`);
      const episodes = await s.getShowEpisodes(show.id);
      const listens = await s.getQualifiedListenCountsForEpisodes(episodes, periodOf(a.period));
      return {
        id: show.id, title: show.Title, slug: show.Slug, description: show.Description, cast: (show.Cast ?? []).map((c) => c.Cast_id?.Name).filter(Boolean), period: periodOf(a.period),
        episodes: episodes.map((e) => ({ id: e.id, title: e.Title, date: e.Date, tags: (e.Tags ?? []).map((t) => t.Tags_id?.Title).filter(Boolean), listens: listens.get(String(e.id)) ?? 0 })),
      };
    },
  },
  {
    name: 'get_episode_stats',
    description: 'One episode\'s analytics screen: starts and listens (archive and live), shares, page views, and the retention curve (percent of listeners still there at each minute). The length is estimated from the file size.',
    inputSchema: { type: 'object', properties: { episodeId: num, period }, required: ['episodeId'] },
    run: async (_u, a) => {
      const s = cmsService(), id = Number(a.episodeId);
      const [episode, an] = await Promise.all([s.getEpisodeById(id), s.getEpisodeAnalytics(id)]);
      if (!episode || !an) throw new HttpError(404, `episode ${a.episodeId} not found`);
      const length = Math.round(estimateEpisodeDurationSeconds(episode) || 3600), since = s.getCutoffDate(periodOf(a.period));
      // one point a minute instead of one every 15 seconds
      const perMinute = (curve: { time: string; retention: number }[]) => curve.filter((_, i) => i % 4 === 0).map((p, i) => ({ minute: i, pct: p.retention }));
      const archive = countQualifiedListensForEpisode(an.listeningSessions, episode, since), live = countQualifiedListensForEpisode(an.listeningSessionsStream, episode, since);
      return {
        id: episode.id, title: episode.Title, date: episode.Date, lengthSeconds: length, period: periodOf(a.period),
        starts: { archive: an.listeningSessions.length, live: an.listeningSessionsStream.length },
        listens: { total: archive + live, archive, live },
        shares: an.trackShares.length, pageViews: an.trackViews.length,
        retentionArchive: perMinute(s.calculateRetentionData(an.listeningSessions, length)),
        retentionLive: perMinute(s.calculateStreamRetentionData(an.listeningSessionsStream, length)),
      };
    },
  },
  {
    name: 'get_web_listeners',
    description: 'Screen "Poslucháči webu": people listening on tlis.sk (anonymous session ids). One-off vs returning, listened vs only started, how many episodes each heard, how much of an episode they finish, and the most recently active listeners. Optional showSlug and episodeId narrow it.',
    inputSchema: { type: 'object', properties: { showSlug: { type: 'string' }, episodeId: num, limit: num } },
    run: async (_u, a) => {
      const s = cmsService(), data = await cmsBulk();
      const show = a.showSlug ? data.shows.find((x) => x.Slug === a.showSlug) : undefined;
      if (a.showSlug && !show) throw new HttpError(404, `show ${a.showSlug} not found`);
      const o = s.getUserOverviewStats(data, show ? { showId: show.id, ...(a.episodeId ? { episodeId: String(a.episodeId) } : {}) } : undefined);
      const { showByEpisodeId } = s.buildShowEpisodeIndex(data.shows, data.episodes);
      return {
        listeners: o.users.length, oneOff: o.bounceVsReturning.bounce, returning: o.bounceVsReturning.returning, oneOffWithoutCookies: o.bounceAnonymity.anonymous,
        listened: o.listenVsStart.listened, startedOnly: o.listenVsStart.startedOnly,
        episodesPerListener: o.episodesPerUserHistogram, completion: o.completionDistribution,
        recent: [...o.users].sort((x, y) => y.lastSeen.localeCompare(x.lastSeen)).slice(0, limitOf(a.limit, 50, 500)).map((x) => ({
          sessionId: x.sessionId, firstSeen: x.firstSeen, lastSeen: x.lastSeen, episodes: x.episodeCount, starts: x.sessionCount, listeningMinutes: Math.round(x.totalListenedSeconds / 60),
          avgCompletionPct: round(x.avgCompletionPct, 0), favouriteShow: x.favoriteEpisodeId ? showByEpisodeId.get(x.favoriteEpisodeId)?.Title ?? null : null,
          returning: x.bounceClass === 'returning', listened: x.hasQualifiedListen, withoutCookies: x.isAnonymous,
        })),
      };
    },
  },
  {
    name: 'get_listener_history',
    description: 'One website listener (sessionId from get_web_listeners): the episodes they played, newest first.',
    inputSchema: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'] },
    run: async (_u, a) => {
      const s = cmsService(), data = await cmsBulk();
      const byId = new Map(data.episodes.map((e) => [String(e.id), e]));
      return s.mergeDuplicateSessions((await s.getUserListeningSessions(String(a.sessionId))) as never[]).map((x: { episode_id?: string; asset_id?: string; type?: string; date_created: string; segments: number[] }) => {
        const e = byId.get(String(x.episode_id ?? x.asset_id ?? ''));
        const { duration, progress } = s.calculateListeningDuration(x.segments || [], estimateEpisodeDurationSeconds(e) || 3600);
        return { date: x.date_created, source: x.type, episodeId: e?.id ?? x.episode_id ?? null, episode: e?.Title ?? null, listenedSeconds: duration, completionPct: round(progress, 0) };
      });
    },
  },
  {
    name: 'get_shares',
    description: 'Screen "Zdieľania": how often episodes were shared from tlis.sk in the last N days (default 30, 0 = all time), the most shared episodes and the latest shares.',
    inputSchema: { type: 'object', properties: { days: num, limit: num } },
    run: async (_u, a) => {
      const days = Number(a.days ?? 30), from = days > 0 ? Date.now() - days * 86_400_000 : 0;
      const all = (await cmsService().getAllTrackShares()) as unknown as { id: number; episode: { id: number; Title?: string } | null; name: string; date_created: string }[];
      const list = all.filter((x) => new Date(x.date_created).getTime() >= from);
      const top = new Map<number, { episodeId: number; title: string; shares: number }>();
      list.forEach((x) => { if (!x.episode?.id) return; const t = top.get(x.episode.id) ?? { episodeId: x.episode.id, title: x.episode.Title ?? x.name, shares: 0 }; t.shares++; top.set(x.episode.id, t); });
      return {
        days: days > 0 ? days : 'all', shares: list.length, sharedEpisodes: top.size, sharesAllTime: all.length,
        top: [...top.values()].sort((x, y) => y.shares - x.shares).slice(0, 20),
        latest: list.slice(0, limitOf(a.limit, 25, 200)).map((x) => ({ at: x.date_created, episodeId: x.episode?.id ?? null, title: x.episode?.Title ?? x.name })),
      };
    },
  },
  {
    name: 'get_web_live_stats',
    description: 'Screen "Naživo na webe": how many people had the live player on tlis.sk open. The highest count ever, the last broadcast (peak, average, distinct listeners, matched episode), the best live episodes, and the daily peak for the last N days (default 30). Icecast\'s own numbers are in get_listener_stats.',
    inputSchema: { type: 'object', properties: { days: num } },
    run: async (_u, a) => {
      const s = cmsService();
      const [samples, st] = await Promise.all([s.getAllStreamListeners(), s.getEpisodeStreamStats()]);
      const i = s.getStreamListenerInsights(samples, st.episodes, st.sessions, st.episodeShowSlugs);
      const from = Date.now() - limitOf(a.days, 30, 365) * 86_400_000, daily = new Map<string, number>();
      samples.forEach((x) => { if (new Date(x.date_created).getTime() < from) return; const d = x.date_created.slice(0, 10); daily.set(d, Math.max(daily.get(d) ?? 0, x.count)); });
      return {
        allTimePeak: i.allTimePeak,
        lastBroadcast: i.lastStream && { start: i.lastStream.start, end: i.lastStream.end, peak: i.lastStream.peakListeners, average: round(i.lastStream.avgListeners), distinctListeners: i.lastStream.uniqueListeners, episode: i.lastStream.episode?.Title ?? null, episodeId: i.lastStream.episode?.id ?? null },
        bestLiveEpisodes: i.topEpisodes.map((x) => ({ episodeId: x.episode.id, title: x.episode.Title, date: x.episode.Date, distinctListeners: x.uniqueListeners, peak: x.peakListeners })),
        dailyPeak: [...daily.entries()].sort().map(([day, peak]) => ({ day, peak })),
      };
    },
  },
];
