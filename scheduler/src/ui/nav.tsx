'use client';
// Where the user is: a view, plus the mountpoint for the per-mountpoint views. Kept in the URL hash
// (#/mounts, #/m/tlis/calendar, #/m/tlis/segments, #/library, #/replay …) so links and refresh work.
import { createContext, useContext } from 'react';
import type { Crumb } from './dash';
import type { Me, StreamInfo } from './api';

export type View = 'overview' | 'mounts' | 'calendar' | 'segments' | 'library' | 'replay' | 'listeners' | 'agents' | 'settings';
export type Route = { view: View; stream?: string };

const TOP: View[] = ['overview', 'mounts', 'library', 'replay', 'listeners', 'agents', 'settings'];

export function parseHash(hash: string): Route {
  const p = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (p[0] === 'm' && p[1]) return { view: p[2] === 'segments' ? 'segments' : 'calendar', stream: decodeURIComponent(p[1]) };
  return { view: (TOP as string[]).includes(p[0]) ? (p[0] as View) : 'overview' };
}

export const formatHash = (r: Route) => (r.stream && (r.view === 'calendar' || r.view === 'segments') ? `#/m/${encodeURIComponent(r.stream)}/${r.view}` : `#/${r.view}`);

export interface Nav {
  me: Me; route: Route; streams: StreamInfo[];
  go: (r: Route) => void;
  reloadStreams: () => Promise<void>;
}
export const NavContext = createContext<Nav | null>(null);
export function useNav(): Nav {
  const n = useContext(NavContext);
  if (!n) throw new Error('NavContext missing');
  return n;
}

export const VIEW_LABEL: Record<View, string> = {
  overview: 'Prehľad', mounts: 'Mountpointy', calendar: 'Kalendár', segments: 'Segmenty',
  library: 'Knižnica', replay: 'Záznamy', listeners: 'Poslucháči', agents: 'Agenti (MCP)', settings: 'Nastavenia',
};

export const mountLabel = (s?: StreamInfo) => (s ? `${s.title} · /${s.name}.mp3` : '?');

/** Mountpointy › <mount> › <view> */
export function streamCrumbs(nav: Nav, view: 'calendar' | 'segments'): Crumb[] {
  const s = nav.streams.find((x) => x.name === nav.route.stream) ?? nav.streams[0];
  return [
    { label: 'Mountpointy', go: () => nav.go({ view: 'mounts' }) },
    { label: mountLabel(s), go: () => nav.go({ view: view === 'calendar' ? 'segments' : 'calendar', stream: s?.name }) },
    { label: VIEW_LABEL[view] },
  ];
}
