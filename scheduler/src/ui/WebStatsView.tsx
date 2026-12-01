'use client';
// Návštevnosť webu: who comes to tlis.sk, from where, when, what they do there and whether they come back.
// The numbers are Umami's (analytics.webenta.sk); the curator's backend asks for them and keeps them five minutes
// (lib/webStats.ts), so this screen is one request.
import { useEffect, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, clock } from './api';
import { Card, Empty, ErrorBox, Loading, PageBar, Pills, Row, Rows, Stat, Stats, chart, cx, type Tone } from './kit';
import type { Cohort, Count, Funnel, Range, WebStats } from '@/lib/webStats';

const RANGE_OPTIONS: { value: Range; label: string }[] = [{ value: '24h', label: '24 hodín' }, { value: '7d', label: '7 dní' }, { value: '30d', label: '30 dní' }, { value: '90d', label: '90 dní' }];
const BEFORE: Record<Range, string> = { '24h': 'oproti predošlým 24 hodinám', '7d': 'oproti predošlým 7 dňom', '30d': 'oproti predošlým 30 dňom', '90d': 'oproti predošlým 90 dňom' };
const DAYS = ['Po', 'Ut', 'St', 'Št', 'Pi', 'So', 'Ne'];
const nf = (v: number) => v.toLocaleString('sk-SK');
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);
const change = (now: number, before: number | undefined) => (before ? ((now - before) / before) * 100 : null);
const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

// what Umami calls things, in Slovak
const CHANNEL: Record<string, string> = {
  direct: 'Priamo', organicSearch: 'Vyhľadávače', organicSocial: 'Sociálne siete', referral: 'Odkazy z iných stránok', paidSearch: 'Platené vyhľadávanie', paidSocial: 'Platené siete',
  email: 'E-mail', organicVideo: 'Video', paidVideo: 'Platené video', organicShopping: 'Obchody', paidShopping: 'Platené obchody', affiliate: 'Partneri', sms: 'SMS', display: 'Bannery', paidAds: 'Reklama',
};
const DEVICE: Record<string, string> = { laptop: 'Notebook', mobile: 'Mobil', desktop: 'Stolný počítač', tablet: 'Tablet' };
const EVENT: Record<string, string> = {
  'Play/Pause': 'Prehrať / pauza', 'Filter Shows': 'Filter relácií', 'Play Disabled': 'Klik na prehrávač bez obsahu', nav_link_click: 'Klik v menu', show_click: 'Klik na reláciu',
  player_listening_time: 'Počúvanie (každých 5 min)', carousel_swipe: 'Posun karuselu', nav_mobile_link_click: 'Klik v mobilnom menu', nav_mobile_dropdown_toggle: 'Otvorenie mobilného menu',
  'Search Shows': 'Hľadanie relácií', article_click: 'Klik na článok', 'Program Episode Click': 'Klik na epizódu v programe', 'Program Episode View': 'Epizóda v programe videná',
  player_return_live: 'Návrat na živé vysielanie', 'Program Episode Play': 'Prehratie epizódy z programu', language_change: 'Zmena jazyka', social_link_click: 'Klik na sociálnu sieť',
};
const FILTER: Record<string, string> = { active: 'Aktívne', archived: 'Archívne', digital: 'Digitálne' };
const country = (code: string) => { try { return new Intl.DisplayNames(['sk'], { type: 'region' }).of(code) ?? code; } catch { return code; } };
const language = (code: string) => { try { return new Intl.DisplayNames(['sk'], { type: 'language' }).of(code) ?? code; } catch { return code; } };

/** A ranking with a bar under each line; the bar is the share of the biggest. */
function Ranking({ rows, tone = 'blue', name = (x) => x, limit = 8, share }: { rows: Count[] | null; tone?: Tone; name?: (x: string) => string; limit?: number; share?: boolean }) {
  if (!rows) return <Empty>Umami tieto čísla nedal.</Empty>;
  if (!rows.length) return <Empty>Pre zvolené obdobie nie sú dáta.</Empty>;
  const top = rows.slice(0, limit), max = top[0].count || 1, sum = rows.reduce((a, r) => a + r.count, 0);
  return <Rows>{top.map((r, i) => <Row key={r.name} rank={i + 1} title={name(r.name)} value={share ? `${pct(r.count, sum)} %` : nf(r.count)} sub={share ? nf(r.count) : undefined} tone={tone} meter={(r.count / max) * 100} />)}</Rows>;
}

/** Visits by weekday and hour: the darker the cell, the more people. */
function WeekGrid({ week }: { week: number[][] }) {
  const max = Math.max(1, ...week.flat());
  const best = week.flatMap((row, d) => row.map((v, h) => ({ d, h, v }))).sort((a, b) => b.v - a.v)[0];
  return (
    <div>
      <div className="overflow-x-auto">
        <div className="min-w-[520px]">
          {week.map((row, d) => (
            <div key={d} className="flex items-center gap-[3px] mb-[3px]">
              <div className="w-6 text-[11px] text-gray-400 flex-shrink-0">{DAYS[d]}</div>
              {row.map((v, h) => (
                <div key={h} title={`${DAYS[d]} ${h}:00–${h + 1}:00 · ${nf(v)} návštev`} className="flex-1 h-5 rounded-sm" style={{ backgroundColor: v ? `rgba(212, 60, 74, ${0.12 + 0.88 * (v / max)})` : '#1f2937' }} />
              ))}
            </div>
          ))}
          <div className="flex gap-[3px] pl-[27px] text-[10px] text-gray-500 tabular-nums">
            {Array.from({ length: 24 }, (_, h) => <div key={h} className="flex-1 text-center">{h % 3 === 0 ? h : ''}</div>)}
          </div>
        </div>
      </div>
      {best?.v > 0 && <div className="text-xs text-gray-400 mt-2">Najviac ľudí chodí v {['pondelok', 'utorok', 'stredu', 'štvrtok', 'piatok', 'sobotu', 'nedeľu'][best.d]} medzi {best.h}:00 a {best.h + 1}:00.</div>}
    </div>
  );
}

function FunnelCard({ f }: { f: Funnel }) {
  const last = f.steps[f.steps.length - 1];
  return (
    <Card title={f.title} hint={f.about}>
      <div className="space-y-2">
        {f.steps.map((s, i) => (
          <div key={i}>
            <div className="flex items-baseline justify-between gap-2 text-xs mb-1">
              <span className="text-gray-200 truncate">{i + 1}. {s.label}</span>
              <span className="tabular-nums text-white font-semibold flex-shrink-0">{nf(s.visitors)} <span className="text-gray-500 font-normal">· {Math.round(s.kept * 100)} %</span></span>
            </div>
            <div className="h-2 rounded bg-gray-900/60 overflow-hidden"><div className="h-full rounded" style={{ width: `${Math.max(1, s.kept * 100)}%`, backgroundColor: chart.color.tlis }} /></div>
            {s.lost != null && s.lost > 0 && <div className="text-[11px] text-gray-500 mt-0.5">odpadlo {Math.round(s.lost * 100)} % z predošlého kroku</div>}
          </div>
        ))}
      </div>
      <div className="text-xs text-gray-400 mt-3">{f.steps[0].visitors ? `Do konca sa dostane ${Math.round(last.kept * 100)} % ľudí z prvého kroku.` : 'V tomto období nikto nezačal prvým krokom.'}</div>
    </Card>
  );
}

/** People first seen in a week (a row), and how many of them came again in the weeks after (the columns). */
function Cohorts({ rows }: { rows: Cohort[] }) {
  const shown = rows.filter((r) => r.size > 0).slice(-10);
  const width = Math.min(9, Math.max(1, ...shown.map((r) => r.back.length)));
  if (!shown.length) return <Empty>Za posledných 90 dní nie sú dáta.</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs tabular-nums">
        <thead>
          <tr className="text-gray-400 text-left">
            <th className="font-normal py-1 pr-3 whitespace-nowrap">Prvá návšteva v týždni od</th>
            <th className="font-normal py-1 pr-3 text-right">Ľudí</th>
            {Array.from({ length: width - 1 }, (_, i) => <th key={i} className="font-normal py-1 px-1 text-center whitespace-nowrap">o {i + 1} týž.</th>)}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.week}>
              <td className="py-0.5 pr-3 text-gray-200 whitespace-nowrap">{new Date(`${r.week}T12:00:00`).toLocaleDateString('sk-SK', { day: 'numeric', month: 'numeric', year: 'numeric' })}</td>
              <td className="py-0.5 pr-3 text-right text-white font-semibold">{nf(r.size)}</td>
              {Array.from({ length: width - 1 }, (_, i) => {
                const v = r.back[i + 1];
                if (v === undefined) return <td key={i} className="p-0.5"><div className="h-6 rounded-sm bg-gray-900/30" /></td>;
                const share = r.size ? v / r.size : 0;
                return <td key={i} className="p-0.5"><div title={`${nf(v)} z ${nf(r.size)} ľudí`} className={cx('h-6 rounded-sm flex items-center justify-center', share > 0.35 ? 'text-white' : 'text-gray-200')} style={{ backgroundColor: `rgba(59, 130, 246, ${0.08 + 0.92 * Math.min(1, share * 2)})` }}>{Math.round(share * 100)} %</div></td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function WebStatsView() {
  const [range, setRange] = useState<Range>('30d');
  const [data, setData] = useState<WebStats | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let on = true;
    setData(null); setErr('');
    api<WebStats>(`/api/webstats?range=${range}`).then((d) => { if (on) setData(d); }).catch((e) => { if (on) setErr((e as Error).message); });
    return () => { on = false; };
  }, [range]);

  const hourly = range === '24h';
  const tick = (t: string) => new Date(t.replace(' ', 'T')).toLocaleString('sk-SK', hourly ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'numeric' });
  const full = (t: unknown) => new Date(String(t).replace(' ', 'T')).toLocaleString('sk-SK', hourly ? { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' } : { weekday: 'long', day: 'numeric', month: 'long' });
  const s = data?.stats, b = s?.before ?? undefined;
  const bounce = s ? pct(s.bounces, s.visits) : 0, bounceBefore = b ? pct(b.bounces, b.visits) : 0;
  const perVisit = s?.visits ? s.totaltime / s.visits : 0, perVisitBefore = b?.visits ? b.totaltime / b.visits : 0;
  const listenTotal = data?.listening?.reduce((a, r) => a + r.count, 0) ?? 0;
  const half = (() => { let acc = 0; for (const r of data?.listening ?? []) { acc += r.count; if (acc >= listenTotal / 2) return r.minutes; } return 0; })();

  return (
    <>
      <PageBar title="Návštevnosť webu">
        {data?.now != null && <span className="flex items-center gap-1.5 text-xs text-gray-400"><span className={cx('w-2 h-2 rounded-full', data.now ? 'bg-green-500' : 'bg-gray-600')} />{data.now ? `${nf(data.now)} práve na webe` : 'práve nikto na webe'}</span>}
        <Pills value={range} options={RANGE_OPTIONS} onChange={setRange} />
      </PageBar>
      <ErrorBox>{err}</ErrorBox>
      {!data ? (err ? null : <Loading text="Pýtam sa Umami…" />) : !data.configured ? (
        <Empty>Kurátor nemá meno a heslo do Umami (UMAMI_USER, UMAMI_PASSWORD), takže návštevnosť tlis.sk nečíta.</Empty>
      ) : (
        <>
          <ErrorBox>{data.error}</ErrorBox>
          {s && (
            <Stats className="md:grid-cols-5">
              <Stat label="Návštevníci" tone="blue" value={nf(s.visitors)} delta={change(s.visitors, b?.visitors)} sub={BEFORE[range]} />
              <Stat label="Návštevy" tone="purple" value={nf(s.visits)} delta={change(s.visits, b?.visits)} sub={s.visitors ? `${(s.visits / s.visitors).toFixed(1).replace('.', ',')} na človeka` : undefined} />
              <Stat label="Zobrazenia stránok" tone="red" value={nf(s.pageviews)} delta={change(s.pageviews, b?.pageviews)} sub={s.visits ? `${(s.pageviews / s.visits).toFixed(1).replace('.', ',')} na návštevu` : undefined} />
              <Stat label="Odišli po jednej stránke" tone="yellow" value={`${bounce} %`} sub={b ? `predtým ${bounceBefore} %` : undefined} />
              <Stat label="Priemerná návšteva" tone="green" value={mmss(perVisit)} delta={change(perVisit, perVisitBefore)} sub="minúty:sekundy" />
            </Stats>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-5 gap-3 mb-3 items-start">
            <Card className="xl:col-span-3" title="Návštevy a zobrazenia v čase" hint={hourly ? 'po hodinách' : 'po dňoch'}>
              {data.series?.length ? (
                <ResponsiveContainer width="100%" height={280}>
                  <AreaChart data={data.series}>
                    <CartesianGrid {...chart.grid} />
                    <XAxis dataKey="t" {...chart.axis} tickFormatter={tick} minTickGap={40} />
                    <YAxis {...chart.axis} allowDecimals={false} width={36} />
                    <Tooltip {...chart.tooltip} labelFormatter={full} />
                    <Area type="monotone" dataKey="pageviews" name="Zobrazenia" stroke={chart.color.tlis} fill={chart.color.tlis} fillOpacity={0.15} strokeWidth={2} />
                    <Area type="monotone" dataKey="sessions" name="Návštevy" stroke={chart.color.blue} fill={chart.color.blue} fillOpacity={0.15} strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              ) : <Empty>{data.series ? 'Pre zvolené obdobie nie sú dáta.' : 'Umami tieto čísla nedal.'}</Empty>}
            </Card>
            <Card className="xl:col-span-2" title="Kedy ľudia chodia" hint="návštevy podľa dňa v týždni a hodiny">
              {data.week ? <WeekGrid week={data.week} /> : <Empty>Umami tieto čísla nedal.</Empty>}
            </Card>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 mb-3 items-start">
            <Card title="Odkiaľ prichádzajú" hint="druh zdroja"><Ranking rows={data.channels} name={(x) => CHANNEL[x] ?? x} tone="purple" share /></Card>
            <Card title="Z ktorých stránok" hint="odkazujúce stránky"><Ranking rows={data.referrers} tone="purple" /></Card>
            <Card title="Krajiny"><Ranking rows={data.countries} name={country} tone="blue" share /></Card>
            <Card title="Mestá"><Ranking rows={data.cities} tone="blue" /></Card>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-5 gap-3 mb-3 items-start">
            <Card className="xl:col-span-3" flush title="Najnavštevovanejšie stránky" hint="koľko ľudí ich videlo, koľkí hneď odišli a ako dlho na nich boli">
              {data.pages?.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs tabular-nums">
                    <thead><tr className="text-gray-400 text-left">
                      <th className="font-normal px-3 py-2">Stránka</th><th className="font-normal px-2 py-2 text-right">Ľudia</th><th className="font-normal px-2 py-2 text-right">Zobrazenia</th>
                      <th className="font-normal px-2 py-2 text-right whitespace-nowrap">Hneď odišli</th><th className="font-normal px-3 py-2 text-right whitespace-nowrap">Čas na návštevu</th>
                    </tr></thead>
                    <tbody>{data.pages.map((p) => (
                      <tr key={p.name} className="border-t border-gray-700/60">
                        <td className="px-3 py-1.5 text-gray-100 max-w-[320px] truncate" title={p.name}>{p.name}</td>
                        <td className="px-2 py-1.5 text-right text-white font-semibold">{nf(p.visitors)}</td>
                        <td className="px-2 py-1.5 text-right text-gray-300">{nf(p.pageviews)}</td>
                        <td className={cx('px-2 py-1.5 text-right', pct(p.bounces, p.visits) >= 75 ? 'text-amber-300' : 'text-gray-300')}>{pct(p.bounces, p.visits)} %</td>
                        <td className="px-3 py-1.5 text-right text-gray-300">{mmss(p.visits ? p.totaltime / p.visits : 0)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              ) : <div className="p-3"><Empty>{data.pages ? 'Pre zvolené obdobie nie sú dáta.' : 'Umami tieto čísla nedal.'}</Empty></div>}
            </Card>
            <div className="xl:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
              <Card title="Kde začínajú" hint="prvá stránka návštevy"><Ranking rows={data.entry} tone="green" limit={6} /></Card>
              <Card title="Kde končia" hint="posledná stránka návštevy"><Ranking rows={data.exit} tone="orange" limit={6} /></Card>
            </div>
          </div>

          <h2 className="text-sm font-semibold text-white mt-5 mb-2">Počúvanie na webe</h2>
          <div className="grid grid-cols-1 xl:grid-cols-5 gap-3 mb-3 items-start">
            <Card className="xl:col-span-3" title="Stlačenia prehrávača v čase" hint="udalosť Prehrať / pauza, ktorú hlási stránka">
              {data.plays?.length ? (
                <ResponsiveContainer width="100%" height={220}>
                  <LineChart data={data.plays}>
                    <CartesianGrid {...chart.grid} />
                    <XAxis dataKey="t" {...chart.axis} tickFormatter={tick} minTickGap={40} />
                    <YAxis {...chart.axis} allowDecimals={false} width={36} />
                    <Tooltip {...chart.tooltip} labelFormatter={full} />
                    <Line type="monotone" dataKey="count" name="Stlačenia" stroke={chart.color.amber} strokeWidth={2} dot={data.plays.length < 40} />
                  </LineChart>
                </ResponsiveContainer>
              ) : <Empty>{data.plays ? 'Pre zvolené obdobie nie sú dáta.' : 'Umami tieto čísla nedal.'}</Empty>}
            </Card>
            <Card className="xl:col-span-2" title="Ako dlho počúvajú" hint={listenTotal ? `prehrávač sa hlási každých 5 minút; polovica hlásení je do ${half} minút` : 'prehrávač sa hlási každých 5 minút'}>
              {data.listening?.length ? (
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={data.listening}>
                    <CartesianGrid {...chart.grid} vertical={false} />
                    <XAxis dataKey="minutes" {...chart.axis} tickFormatter={(m) => `${m}′`} minTickGap={12} />
                    <YAxis {...chart.axis} allowDecimals={false} width={32} />
                    <Tooltip {...chart.tooltip} labelFormatter={(m) => `po ${m} minútach počúvania`} cursor={{ fill: '#374151', opacity: 0.4 }} />
                    <Bar dataKey="count" name="Hlásenia" fill={chart.color.amber} radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : <Empty>{data.listening ? 'Pre zvolené obdobie nie sú dáta.' : 'Umami tieto čísla nedal.'}</Empty>}
            </Card>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 mb-3 items-start">
            <Card title="Čo si púšťajú" hint="názov v prehrávači pri stlačení"><Ranking rows={data.played} tone="yellow" /></Card>
            <Card title="Na ktoré relácie klikajú" hint="aj z ktorých počúvajú"><Ranking rows={data.shows} tone="yellow" /></Card>
            <Card title="Čo hľadajú" hint="hľadanie v reláciách"><Ranking rows={data.searches} tone="green" /></Card>
            <Card title="Čo klikajú v menu"><Ranking rows={data.menu} tone="green" /></Card>
          </div>

          <h2 className="text-sm font-semibold text-white mt-5 mb-2">Lieviky</h2>
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-3 mb-3 items-start">
            {data.funnels ? data.funnels.map((f) => <FunnelCard key={f.id} f={f} />) : <Card title="Lieviky"><Empty>Umami kurátorovi tento report nedal.</Empty></Card>}
          </div>

          <h2 className="text-sm font-semibold text-white mt-5 mb-2">Vracajú sa?</h2>
          <div className="grid grid-cols-1 xl:grid-cols-5 gap-3 mb-3 items-start">
            <Card className="xl:col-span-3" title="Návraty podľa týždňa prvej návštevy" hint="posledných 90 dní bez ohľadu na zvolené obdobie; percento je najmenej toľko ľudí, koľko sa vrátilo v daný týždeň">
              {data.cohorts ? <Cohorts rows={data.cohorts} /> : <Empty>Umami kurátorovi tento report nedal.</Empty>}
            </Card>
            <Card className="xl:col-span-2" title="Najčastejšie cesty" hint="čo ľudia robia po sebe: stránky a udalosti">
              {data.journeys?.length ? <Rows>{data.journeys.slice(0, 10).map((j, i) => (
                <Row key={i} title={<span className="whitespace-normal leading-snug">{j.steps.map((x, k) => <span key={k}>{k > 0 && <span className="text-gray-500"> → </span>}{EVENT[x] ?? x}</span>)}</span>} value={nf(j.count)} tone="blue" />
              ))}</Rows> : <Empty>{data.journeys ? 'Pre zvolené obdobie nie sú dáta.' : 'Umami kurátorovi tento report nedal.'}</Empty>}
            </Card>
          </div>

          <h2 className="text-sm font-semibold text-white mt-5 mb-2">Na čom a čo ešte</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 mb-3 items-start">
            <Card title="Zariadenia"><Ranking rows={data.devices} name={(x) => DEVICE[x] ?? x} tone="blue" share /></Card>
            <Card title="Prehliadače"><Ranking rows={data.browsers} tone="blue" share limit={6} /></Card>
            <Card title="Systémy"><Ranking rows={data.os} tone="blue" share limit={6} /></Card>
            <Card title="Jazyk prehliadača"><Ranking rows={data.languages} name={language} tone="blue" share limit={6} /></Card>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-5 gap-3 mb-3 items-start">
            <Card className="xl:col-span-3" title="Všetko, čo stránka hlási" hint="udalosti z tlis.sk za zvolené obdobie"><Ranking rows={data.events} name={(x) => EVENT[x] ?? x} tone="purple" limit={20} /></Card>
            <Card className="xl:col-span-2" title="Filter relácií" hint="ktorý filter si ľudia zapínajú"><Ranking rows={data.filters} name={(x) => FILTER[x] ?? x} tone="purple" share /></Card>
          </div>

          <div className="text-xs text-gray-500 mb-4">{data.website} · zdroj Umami (analytics.webenta.sk) · načítané o {clock(data.at)}, čísla sa držia 5 minút.</div>
        </>
      )}
    </>
  );
}
