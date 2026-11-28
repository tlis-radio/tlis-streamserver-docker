'use client';
// What the CMS statistics screens share: the service, the bulk download (kept for a few minutes so moving between
// screens does not fetch every listening session again), per-show numbers, the period picker and formatters.
import { useEffect, useState } from 'react';
import { Pills } from '../kit';
import { cms } from './client';
import { type TimeFilter } from './period';
import { DashboardService } from './service';
import { showStatsWith, type Bulk, type ShowStat } from './stats';

export const service = new DashboardService(cms);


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

export type { Bulk, ShowStat };
/** Per-show numbers for the selected period (stats.ts). */
export const showStats = (data: Bulk, period: TimeFilter): ShowStat[] => showStatsWith(service, data, period);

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
