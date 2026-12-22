'use client';
// Where the user is, and how the app is laid out for what they are doing.
//
// Screens (views) live in the URL hash so links and refresh work:
//   #/my  #/stats  #/shows  #/shows/<slug>  #/shows/<slug>/<episode>  #/audience?show=&episode=&session=  #/shares
//   #/webstream  #/mounts  #/m/<mount>/calendar  #/m/<mount>/segments  #/m/<mount>/teasers  #/library  #/replay  #/listeners  #/studio
//   #/visits  #/diag  #/agents  #/transcripts  #/transcripts/<episode>?t=<ms>  #/settings
//   #/editor  #/editor?project=<id>  #/editor?episode=<id>&from=<ms>&to=<ms>   (Strih: the clip editor, see EditorView)
//
// Roles are what a person is doing right now (moderating a show, programming the stream, PR, web, studio), not
// permissions: everyone sees every screen. A role only picks the landing screen and which screens come first in the
// menu, and it is switched with one click because the same person does several of them.
import { createContext, useContext } from 'react';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import {
  faBullhorn, faChartColumn, faChartLine, faClipboardList, faClockRotateLeft, faClosedCaptioning, faGauge, faGear, faGlobe, faHeadphones, faHeartPulse, faMicrophone,
  faMicrophoneLines, faMusic, faRobot, faSatelliteDish, faScissors, faShareNodes, faSliders, faTowerBroadcast, faUser, faUsers,
} from '@fortawesome/free-solid-svg-icons';
import type { Crumb } from './kit';
import type { Me, StreamInfo } from './api';

export type View =
  | 'my' | 'stats' | 'visits' | 'shows' | 'show' | 'episode' | 'audience' | 'shares' | 'webstream'
  | 'mounts' | 'calendar' | 'segments' | 'teasers' | 'library' | 'replay' | 'listeners' | 'studio' | 'diag' | 'agents' | 'transcripts' | 'transcript' | 'editor' | 'settings';
export type Route = { view: View; stream?: string; slug?: string; id?: string; params?: Record<string, string> };

/** Screens that have a menu entry (the rest are reached from one of these). */
export const VIEWS: Partial<Record<View, { label: string; icon: IconDefinition; admin?: boolean }>> = {
  my: { label: 'Moje relácie', icon: faUser },
  stats: { label: 'Štatistiky', icon: faChartLine },
  visits: { label: 'Návštevnosť webu', icon: faChartColumn },
  shows: { label: 'Relácie', icon: faMicrophone },
  audience: { label: 'Poslucháči webu', icon: faUsers },
  shares: { label: 'Zdieľania', icon: faShareNodes },
  webstream: { label: 'Naživo na webe', icon: faSatelliteDish },
  mounts: { label: 'Mountpointy', icon: faTowerBroadcast },
  library: { label: 'Knižnica', icon: faMusic },
  replay: { label: 'Záznamy', icon: faClockRotateLeft },
  listeners: { label: 'Poslucháči streamu', icon: faHeadphones },
  studio: { label: 'Štúdio', icon: faGauge },
  diag: { label: 'Stav systému', icon: faHeartPulse },
  agents: { label: 'Agenti (MCP)', icon: faRobot },
  transcripts: { label: 'Prepisovňa', icon: faClosedCaptioning },
  editor: { label: 'Strih', icon: faScissors },
  settings: { label: 'Nastavenia', icon: faGear, admin: true },
};
const MENU = Object.keys(VIEWS) as View[];

export type Role = 'moderator' | 'dramaturg' | 'pr' | 'web' | 'technik';
/** `views[0]` is the role's landing screen; the rest is its part of the menu, in order. */
export const ROLES: { id: Role; label: string; hint: string; icon: IconDefinition; views: View[] }[] = [
  { id: 'moderator', label: 'Moderátor', hint: 'Moje relácie a ich čísla', icon: faMicrophoneLines, views: ['my', 'shows', 'audience', 'replay'] },
  { id: 'dramaturg', label: 'Dramaturg', hint: 'Bloky, playlisty, program', icon: faClipboardList, views: ['mounts', 'library', 'replay'] },
  { id: 'pr', label: 'PR', hint: 'Čo sa počúva a čo propagovať', icon: faBullhorn, views: ['stats', 'visits', 'shows', 'audience', 'shares', 'transcripts', 'editor', 'webstream', 'mounts'] },
  { id: 'web', label: 'Web', hint: 'Čo beží a čo nie', icon: faGlobe, views: ['diag', 'visits', 'agents', 'transcripts', 'settings', 'listeners'] },
  { id: 'technik', label: 'Technik', hint: 'Štúdio, stream, živé čísla', icon: faSliders, views: ['studio', 'listeners', 'webstream', 'replay', 'mounts'] },
];
export const roleOf = (id: Role) => ROLES.find((r) => r.id === id)!;
/** Every menu screen that is not in the role's own part. */
export const otherViews = (id: Role) => MENU.filter((v) => !roleOf(id).views.includes(v));

const ROLE_KEY = 'tlis-curator-role';
/** The role last used here; otherwise a guess from the CMS role name. */
export function initialRole(me: Me): Role {
  try {
    const saved = localStorage.getItem(ROLE_KEY) as Role | null;
    if (saved && ROLES.some((r) => r.id === saved)) return saved;
  } catch { /* private mode */ }
  const n = (me.roleName ?? '').toLowerCase();
  if (n.includes('techni')) return 'technik';
  if (n.includes('dramat')) return 'dramaturg';
  if (n.includes('web') || n.includes('admin')) return 'web';
  if (/\bpr\b/.test(n)) return 'pr';
  return 'moderator';
}
export const saveRole = (r: Role) => { try { localStorage.setItem(ROLE_KEY, r); } catch { /* private mode */ } };

/** Menu entry a screen belongs under (a show's page lights up "Relácie"). */
/** Screens that belong to one mountpoint. */
export type StreamView = 'calendar' | 'segments' | 'teasers';
export const isStreamView = (v: View): v is StreamView => v === 'calendar' || v === 'segments' || v === 'teasers';

export const menuOf = (v: View): View => (v === 'show' || v === 'episode' ? 'shows' : v === 'transcript' ? 'transcripts' : isStreamView(v) ? 'mounts' : v);

export function parseHash(hash: string, landing: View): Route {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const p = path.split('/').filter(Boolean).map(decodeURIComponent);
  const params = Object.fromEntries(new URLSearchParams(query));
  if (p[0] === 'm' && p[1]) return { view: p[2] === 'segments' || p[2] === 'teasers' ? p[2] : 'calendar', stream: p[1] };
  if (p[0] === 'shows' && p[1]) return p[2] ? { view: 'episode', slug: p[1], id: p[2] } : { view: 'show', slug: p[1] };
  if (p[0] === 'settings' && p[1] === 'diag') return { view: 'diag' };
  if (p[0] === 'overview') return { view: 'studio' };
  if (p[0] === 'transcripts' && p[1]) return { view: 'transcript', id: p[1], params };
  return { view: (MENU as string[]).includes(p[0]) ? (p[0] as View) : landing, params };
}

export function formatHash(r: Route) {
  if (r.stream && isStreamView(r.view)) return `#/m/${encodeURIComponent(r.stream)}/${r.view}`;
  if (r.view === 'show' && r.slug) return `#/shows/${encodeURIComponent(r.slug)}`;
  if (r.view === 'episode' && r.slug && r.id) return `#/shows/${encodeURIComponent(r.slug)}/${encodeURIComponent(r.id)}`;
  const q = new URLSearchParams(Object.entries(r.params ?? {}).filter(([, v]) => v)).toString();
  if (r.view === 'transcript' && r.id) return `#/transcripts/${encodeURIComponent(r.id)}${q ? `?${q}` : ''}`;
  return `#/${r.view}${q ? `?${q}` : ''}`;
}

export interface Nav {
  me: Me; route: Route; streams: StreamInfo[]; role: Role;
  go: (r: Route) => void;
  reloadStreams: () => Promise<void>;
}
export const NavContext = createContext<Nav | null>(null);
export function useNav(): Nav {
  const n = useContext(NavContext);
  if (!n) throw new Error('NavContext missing');
  return n;
}

export const VIEW_LABEL = (v: View) => VIEWS[v]?.label ?? (v === 'calendar' ? 'Kalendár' : v === 'segments' ? 'Bloky' : v === 'teasers' ? 'Teasery' : '');

export const mountLabel = (s?: StreamInfo) => (s ? `${s.title} · /${s.name}.mp3` : '?');

/** Mountpointy › <mount> › <view> */
export function streamCrumbs(nav: Nav, view: StreamView): Crumb[] {
  const s = nav.streams.find((x) => x.name === nav.route.stream) ?? nav.streams[0];
  return [
    { label: 'Mountpointy', go: () => nav.go({ view: 'mounts' }) },
    { label: mountLabel(s), go: () => nav.go({ view: view === 'calendar' ? 'segments' : 'calendar', stream: s?.name }) },
    { label: VIEW_LABEL(view) },
  ];
}
