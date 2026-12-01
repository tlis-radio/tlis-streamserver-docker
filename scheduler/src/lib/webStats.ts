// Návštevnosť webu: what Umami knows about tlis.sk, gathered for one screen (ui/WebStatsView.tsx) and one MCP tool.
//
// One answer holds everything the screen shows for a period: the headline numbers against the period before, the
// curve, where people come from and on what, when they come (weekday x hour), what they do (the site reports its own
// events: play, search, clicks), three funnels, how many come back (cohorts by first visit) and the commonest paths.
// That is some thirty questions to Umami, so the answer is kept for five minutes per period; the screen never talks
// to Umami itself and the login stays in this container (lib/umami.ts).
//
// Every part is asked for on its own and may be missing (null): a view-only user is not let into every report, and
// one slow report must not empty the whole screen.
import { read, site, umamiConfigured } from './umami';

export const RANGES = ['24h', '7d', '30d', '90d'] as const;
export type Range = typeof RANGES[number];
const SPAN: Record<Range, number> = { '24h': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000, '90d': 90 * 86_400_000 };
const TZ = 'Europe/Bratislava';
const KEEP_MS = 5 * 60_000;

export type Count = { name: string; count: number };
export type Headline = { pageviews: number; visitors: number; visits: number; bounces: number; totaltime: number };
export type Page = { name: string; pageviews: number; visitors: number; visits: number; bounces: number; totaltime: number };
export type FunnelStep = { label: string; visitors: number; /** share of the first step that got this far, 0..1 */ kept: number; /** share lost since the step before, 0..1 */ lost: number | null };
export type Funnel = { id: string; title: string; about: string; steps: FunnelStep[] };
/** One cohort: people first seen that week; back[i] = how many of them came again i weeks later (back[0] = all of them). */
export type Cohort = { week: string; size: number; back: number[] };
export type WebStats = {
  configured: boolean; error: string | null; range: Range; website: string | null; at: number; from: number; to: number;
  now: number | null;
  stats: (Headline & { before: Headline | null }) | null;
  /** t = start of the hour (24h) or day, local time "YYYY-MM-DD HH:mm:ss" */
  series: { t: string; pageviews: number; sessions: number }[] | null;
  /** visits by weekday (0 = Monday … 6 = Sunday) and hour of the day */
  week: number[][] | null;
  pages: Page[] | null; entry: Count[] | null; exit: Count[] | null;
  referrers: Count[] | null; channels: Count[] | null; countries: Count[] | null; cities: Count[] | null; languages: Count[] | null;
  devices: Count[] | null; browsers: Count[] | null; os: Count[] | null;
  events: Count[] | null;
  /** plays per day (the site's "Play/Pause" event) */
  plays: { t: string; count: number }[] | null;
  played: Count[] | null; searches: Count[] | null; menu: Count[] | null; shows: Count[] | null; filters: Count[] | null;
  /** how long people listened in one go, in minutes (the player reports it in steps of five) */
  listening: { minutes: number; count: number }[] | null;
  funnels: Funnel[] | null;
  cohorts: Cohort[] | null;
  journeys: { steps: string[]; count: number }[] | null;
};

type XY = { x: string | null; y: number };
type Value = { value: string | null; total: number };
const counts = (rows: XY[]): Count[] => rows.filter((r) => r.x != null && r.x !== '').map((r) => ({ name: String(r.x), count: Number(r.y) || 0 }));
const values = (rows: Value[]): Count[] => rows.filter((r) => r.value != null && r.value !== '' && r.value !== 'null').map((r) => ({ name: String(r.value), count: Number(r.total) || 0 }));
const n = (v: unknown) => Number(v) || 0;
const headline = (s: Partial<Record<keyof Headline, unknown>>): Headline => ({ pageviews: n(s.pageviews), visitors: n(s.visitors), visits: n(s.visits), bounces: n(s.bounces), totaltime: n(s.totaltime) });

/** What the funnels ask. A step is a page (path) or something the site reported (event). */
const FUNNELS: { id: string; title: string; about: string; steps: { type: 'path' | 'event'; value: string; label: string }[] }[] = [
  { id: 'play', title: 'Z domovskej stránky k počúvaniu', about: 'Koľko ľudí, ktorí prišli na domovskú stránku, si niečo pustilo.',
    steps: [{ type: 'path', value: '/sk', label: 'Domovská stránka' }, { type: 'event', value: 'Play/Pause', label: 'Pustili prehrávač' }, { type: 'event', value: 'player_listening_time', label: 'Počúvali aspoň 5 minút' }] },
  { id: 'shows', title: 'Od zoznamu relácií k epizóde', about: 'Koľko ľudí si zo zoznamu relácií otvorilo reláciu a pustilo si z nej niečo.',
    steps: [{ type: 'path', value: '/sk/relacie', label: 'Zoznam relácií' }, { type: 'event', value: 'show_click', label: 'Klikli na reláciu' }, { type: 'event', value: 'Play/Pause', label: 'Pustili prehrávač' }] },
  { id: 'program', title: 'Program: od epizódy v programe k prehraniu', about: 'Koľko ľudí, ktorí videli epizódu v programe, na ňu kliklo a pustilo si ju.',
    steps: [{ type: 'event', value: 'Program Episode View', label: 'Videli epizódu v programe' }, { type: 'event', value: 'Program Episode Click', label: 'Klikli na ňu' }, { type: 'event', value: 'Program Episode Play', label: 'Pustili si ju' }] },
];

/** Monday of the week a "YYYY-MM-DD …" day belongs to, as "YYYY-MM-DD". */
function weekOf(day: string): string {
  const d = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/**
 * Umami answers retention per day of first visit ("of the 29 people first seen on the 1st, 11 came again a day
 * later"). Days are too few people each to read, so they are added up into weeks: people first seen in a week, and
 * how many of them were seen again one, two, three … weeks after their own first day.
 */
function cohorts(rows: { date: string; day: number; visitors: number; returnVisitors: number }[]): Cohort[] {
  const byDate = new Map<string, { size: number; back: Map<number, number> }>();
  for (const r of rows) {
    const c = byDate.get(r.date) ?? { size: 0, back: new Map<number, number>() };
    c.size = Math.max(c.size, n(r.visitors));
    const wk = Math.floor(n(r.day) / 7);
    // a person counts once per week: the busiest day of that week is the closest the daily numbers get to it
    if (n(r.day) > 0) c.back.set(wk, Math.max(c.back.get(wk) ?? 0, n(r.returnVisitors)));
    byDate.set(r.date, c);
  }
  const weeks = new Map<string, Cohort>();
  for (const [date, c] of byDate) {
    const key = weekOf(date);
    const w = weeks.get(key) ?? { week: key, size: 0, back: [] };
    w.size += c.size;
    for (const [wk, v] of c.back) w.back[wk] = (w.back[wk] ?? 0) + v;
    weeks.set(key, w);
  }
  return [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week)).map((w) => ({ ...w, back: Array.from({ length: w.back.length }, (_, i) => (i === 0 ? w.size : Math.min(w.size, w.back[i] ?? 0))) }));
}

async function load(range: Range): Promise<WebStats> {
  const to = Date.now(), from = to - SPAN[range];
  const empty: WebStats = {
    configured: umamiConfigured(), error: null, range, website: null, at: to, from, to, now: null, stats: null, series: null, week: null, pages: null, entry: null, exit: null,
    referrers: null, channels: null, countries: null, cities: null, languages: null, devices: null, browsers: null, os: null, events: null, plays: null, played: null,
    searches: null, menu: null, shows: null, filters: null, listening: null, funnels: null, cohorts: null, journeys: null,
  };
  if (!empty.configured) return empty;
  let s: { id: string; name: string };
  try { s = await site(); } catch (e) { return { ...empty, error: (e as Error).message }; }
  const w = `/api/websites/${s.id}`, q = `startAt=${from}&endAt=${to}`, unit = range === '24h' ? 'hour' : 'day';
  const dates = { startDate: new Date(from).toISOString(), endDate: new Date(to).toISOString() };
  const errors: string[] = [];
  // every part on its own: what fails is null, and the first failure is told on the screen
  const part = <R>(p: Promise<R>): Promise<R | null> => p.catch((e) => { errors.push((e as Error).message); return null; });
  const metric = (type: string, limit = 10) => part(read<XY[]>(`${w}/metrics?${q}&type=${type}&limit=${limit}`).then(counts));
  const prop = (name: string) => part(read<Value[]>(`${w}/event-data/values?${q}&propertyName=${encodeURIComponent(name)}`).then(values));
  const report = <R>(type: string, parameters: Record<string, unknown>) => read<R>(`/api/reports/${type}`, { websiteId: s.id, type, filters: {}, parameters: { ...dates, ...parameters } });

  const [now, stats, series, week, pages, entry, exit, referrers, channels, countries, cities, languages, devices, browsers, os, events, plays, played, searches, menu, shows, filters, minutes, funnels, retention, journeys] = await Promise.all([
    part(read<{ visitors?: unknown; x?: unknown }>(`${w}/active`).then((a) => n(a.visitors ?? a.x))),
    part(read<Partial<Record<keyof Headline, unknown>> & { comparison?: Partial<Record<keyof Headline, unknown>> }>(`${w}/stats?${q}`).then((x) => ({ ...headline(x), before: x.comparison ? headline(x.comparison) : null }))),
    part(read<{ pageviews: { x: string; y: number }[]; sessions: { x: string; y: number }[] }>(`${w}/pageviews?${q}&unit=${unit}&timezone=${TZ}`).then((x) => {
      const by = new Map<string, { t: string; pageviews: number; sessions: number }>();
      for (const p of x.pageviews ?? []) by.set(p.x, { t: p.x, pageviews: n(p.y), sessions: 0 });
      for (const p of x.sessions ?? []) by.set(p.x, { ...(by.get(p.x) ?? { t: p.x, pageviews: 0 }), sessions: n(p.y) });
      return [...by.values()].sort((a, b) => a.t.localeCompare(b.t));
    })),
    // Umami counts the week from Sunday; here it starts on Monday
    part(read<number[][]>(`${w}/sessions/weekly?${q}&timezone=${TZ}`).then((x) => (Array.isArray(x) && x.length === 7 ? [...x.slice(1), x[0]] : null))),
    part(read<Record<string, unknown>[]>(`${w}/metrics/expanded?${q}&type=path&limit=15`).then((rows) => rows.map((r): Page => ({ name: String(r.name ?? ''), pageviews: n(r.pageviews), visitors: n(r.visitors), visits: n(r.visits), bounces: n(r.bounces), totaltime: n(r.totaltime) })))),
    metric('entry', 8), metric('exit', 8), metric('referrer', 10), metric('channel', 10), metric('country', 10), metric('city', 8), metric('language', 8),
    metric('device', 6), metric('browser', 8), metric('os', 8), metric('event', 30),
    part(read<{ x: string; t: string; y: number }[]>(`${w}/events/series?${q}&unit=${unit}&timezone=${TZ}`).then((rows) => rows.filter((r) => r.x === 'Play/Pause').map((r) => ({ t: r.t, count: n(r.y) })).sort((a, b) => a.t.localeCompare(b.t)))),
    prop('title').then((x) => x?.slice(0, 12) ?? null), prop('query').then((x) => x?.filter((v) => v.name.trim().length >= 3).slice(0, 12) ?? null), // the site reports every keystroke: "Ša", "Sa" say nothing prop('text').then((x) => x?.slice(0, 12) ?? null),
    prop('show_slug').then((x) => x?.slice(0, 12) ?? null), prop('filter'),
    prop('duration_minutes').then((x) => x?.map((v) => ({ minutes: Number(v.name), count: v.count })).filter((v) => Number.isFinite(v.minutes)).sort((a, b) => a.minutes - b.minutes) ?? null),
    part(Promise.all(FUNNELS.map(async (f): Promise<Funnel> => {
      const rows = await report<{ visitors: number }[]>('funnel', { window: 60, steps: f.steps.map(({ type, value }) => ({ type, value })) });
      const first = n(rows[0]?.visitors);
      return { id: f.id, title: f.title, about: f.about, steps: f.steps.map((st, i) => {
        const v = n(rows[i]?.visitors), prev = i ? n(rows[i - 1]?.visitors) : 0;
        return { label: st.label, visitors: v, kept: first ? v / first : 0, lost: i && prev ? 1 - v / prev : null };
      }) };
    }))),
    // people coming back are counted over the last 90 days whatever the period: a cohort needs weeks to show anything
    part(read<{ date: string; day: number; visitors: number; returnVisitors: number }[]>('/api/reports/retention', {
      websiteId: s.id, type: 'retention', filters: {}, parameters: { startDate: new Date(to - 90 * 86_400_000).toISOString(), endDate: dates.endDate, timezone: TZ },
    }).then(cohorts)),
    part(report<{ items: (string | null)[]; count: number }[]>('journey', { steps: 4 }).then((rows) => rows
      .map((r) => ({ steps: r.items.filter((x): x is string => !!x), count: n(r.count) })).filter((r) => r.steps.length > 1)
      // Umami pads a path with empty steps, so the same path comes more than once: added up here
      .reduce((all, r) => { const same = all.find((x) => x.steps.join('\n') === r.steps.join('\n')); if (same) same.count += r.count; else all.push(r); return all; }, [] as { steps: string[]; count: number }[])
      .sort((a, b) => b.count - a.count).slice(0, 15))),
  ]);
  return {
    ...empty, website: s.name, error: errors.length ? `Časť čísel Umami nedal (${errors.length}×): ${errors[0]}` : null,
    now, stats, series, week, pages, entry, exit, referrers, channels, countries, cities, languages, devices, browsers, os, events, plays, played, searches, menu, shows, filters,
    listening: minutes, funnels, cohorts: retention, journeys,
  };
}

const g = globalThis as unknown as { __tlisWebStats?: Partial<Record<Range, { at: number; data: Promise<WebStats> }>> };

/** Everything for the screen, for one period. Asked of Umami at most once in five minutes per period. */
export function webStats(range: Range): Promise<WebStats> {
  const cache = (g.__tlisWebStats ??= {});
  const hit = cache[range];
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.data;
  const data = load(range);
  cache[range] = { at: Date.now(), data };
  // an answer with nothing in it (Umami down) is not worth keeping for five minutes
  void data.then((d) => { if (d.configured && !d.stats && cache[range]?.data === data) delete cache[range]; });
  return data;
}
