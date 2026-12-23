'use client';
// Browser side: keeps the CMS tokens in localStorage, refreshes once on 401.

export interface StreamInfo { name: string; title: string; isMain: boolean; defaultSegmentId: number; roleIds: string[]; canProgram: boolean; canEditDefault: boolean }
export interface Me { id: string; name: string; email: string | null; roleName: string | null; admin: boolean; allowed: boolean; manageAll: boolean; viewIps: boolean; streams: StreamInfo[]; cmsUrl?: string }
export interface Track {
  /** image and video are material for clips (Strih): listed only by the Library screen, never offered for the programme */
  id: number; kind: 'song' | 'jingle' | 'recording' | 'image' | 'video'; title: string; artist: string | null; genres: string[]; folder: string; tags: string[];
  file: string; durationSec: number; lastPlayedAt: number | null; uploadedBy: string | null; uploaderName?: string | null; createdAt: number; previewUrl?: string;
  explicit: boolean; // plays only 22:00-06:00
}
export interface Folder { path: string; tracks: number; createdBy: string | null }
export interface Segment {
  id: number; name: string; color: string; ownerId: string | null; ownerName: string | null; isDefault: boolean; defaultOf: string | null;
  jingleEvery: number; startJingleId: number | null; endJingleId: number | null; songIds: number[]; jingleIds: number[];
  /** playlist = a normal segment; single = one file dropped on the calendar; live = marker for a studio broadcast. Only playlists show in Segments. */
  kind: BlockKind; trackId: number | null; episodeId: string | null;
  /** shuffle = a normal segment; sequence = a Zostava: `slots` play in order, `seqLoop` = after the last slot start over (else stop) */
  orderMode: 'shuffle' | 'sequence'; seqLoop: boolean; slots: Slot[];
  /** songs leave N days after they were added (0 = never): out, or into segment `expireTo` */
  expireDays: number; expireTo: number | null;
  /** not named when an upload turns out to be in the library already */
  dupHidden: boolean;
  /** the website's player leaves its name out */
  webHidden: boolean;
  /** linked library folders; their tracks are in songIds / jingleIds too, with `via` set in `added` */
  folders: SegFolder[]; added: Record<number, { at: number; via: string | null }>;
}
export interface SegFolder { folder: string; role: 'song' | 'jingle' }
export interface Teaser {
  id: number; stream: string; name: string; trackId: number; jingleId: number | null; startsAt: number | null; endsAt: number; everyMin: number; enabled: boolean;
  createdBy: string | null; ownerName: string | null; plays: number; lastPlayedAt: number | null;
}
export type BlockKind = 'playlist' | 'single' | 'live';
/** One slot of a Zostava: `count` songs/jingles from a segment, or one fixed file. */
export interface Slot { type: 'segment' | 'track'; segmentId: number | null; pick: 'song' | 'jingle'; count: number; trackId: number | null }
export interface Rule {
  id: number; segmentId: number; stream: string; name: string; days: string; date: string | null; startMinute: number; lengthMin: number;
  repeat: 'weekly' | 'once'; priority: number; share: number; expiresAt: number | null; punctual: boolean;
}
export interface Occurrence { key: string; ruleId: number; ruleName: string; segmentId: number; priority: number; share: number; start: number; end: number; kind?: BlockKind }
export interface LiveSession { id: number; input: 'studio' | 'extra'; start: number; end: number; running: boolean }
export interface CmsEpisode { id: string; title: string; date: string | null; hasAudio: boolean; durationSec: number | null }
/** Hours the station is authorised to air shows; day is the ISO weekday 1 = Mon .. 7 = Sun. */
export interface BroadcastWindow { id?: number; day: number; startMinute: number; endMinute: number }

/** True when [startMinute, startMinute + lengthMin) on that weekday is not fully inside one authorised window. */
export function outsideWindows(windows: BroadcastWindow[], day: number, startMinute: number, lengthMin: number) {
  return !windows.some((w) => w.day === day && startMinute >= w.startMinute && startMinute + lengthMin <= w.endMinute);
}

/** This tab, so live sync does not tell it about its own changes. */
export const CLIENT_ID = Math.random().toString(36).slice(2);

const KEY = 'tlis-curator-auth';
type Tokens = { access_token: string; refresh_token: string };

export const tokens = {
  get: (): Tokens | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; } },
  set: (t: Tokens) => localStorage.setItem(KEY, JSON.stringify(t)),
  clear: () => localStorage.removeItem(KEY),
};

async function refresh(): Promise<boolean> {
  const t = tokens.get();
  if (!t) return false;
  const r = await fetch('/api/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: t.refresh_token }) });
  if (!r.ok) { tokens.clear(); return false; }
  tokens.set(await r.json());
  return true;
}

export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers);
  const t = tokens.get();
  if (t) headers.set('Authorization', `Bearer ${t.access_token}`);
  headers.set('X-Client', CLIENT_ID);
  let body = init.body;
  if (init.json !== undefined) { headers.set('Content-Type', 'application/json'); body = JSON.stringify(init.json); }
  const r = await fetch(path, { ...init, headers, body });
  if (r.status === 401 && retry && await refresh()) return api<T>(path, init, false);
  if (!r.ok) {
    const msg = await r.json().then((j) => j.error as string).catch(() => r.statusText);
    throw new ApiError(r.status, msg || `HTTP ${r.status}`);
  }
  return (r.status === 204 ? undefined : await r.json()) as T;
}

/** A long response read piece by piece (live sync); same login handling as api(). */
export async function apiStream(path: string, signal: AbortSignal, retry = true): Promise<Response> {
  const r = await fetch(path, { signal, headers: { Authorization: `Bearer ${tokens.get()?.access_token ?? ''}` } });
  if (r.status === 401 && retry && await refresh()) return apiStream(path, signal, false);
  if (!r.ok || !r.body) throw new ApiError(r.status, `HTTP ${r.status}`);
  return r;
}

export async function login(email: string, password: string) {
  const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? 'Prihlásenie zlyhalo.');
  tokens.set(j);
}

// ---- formatting ----
const num1 = (n: number) => (Math.round(n * 2) / 2).toLocaleString('sk-SK');
/** Time left, short: "2,5 mes.", "12 dní", "5 h"; "teraz" when it is over. */
export function timeLeft(ms: number) {
  const h = ms / 3_600_000, d = h / 24;
  if (ms <= 0) return 'teraz';
  if (h < 1) return '< 1 h';
  if (d < 1) return `${Math.floor(h)} h`;
  if (d < 45) { const n = Math.floor(d); return `${n} ${n === 1 ? 'deň' : n < 5 ? 'dni' : 'dní'}`; }
  return d < 540 ? `${num1(d / 30.44)} mes.` : `${num1(d / 365.25)} r.`;
}
export const dateSk = (ms: number) => new Date(ms).toLocaleDateString('sk-SK', { day: 'numeric', month: 'numeric', year: 'numeric' });
export const DAYS = ['Po', 'Ut', 'St', 'Št', 'Pi', 'So', 'Ne'];
export const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export const parseHhmm = (s: string) => { const [h, m] = s.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
export const dur = (sec: number) => sec >= 3600 ? `${Math.floor(sec / 3600)}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
export const clock = (ms: number) => new Date(ms).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' });
/** "P3", or "P3 · 30 %" when it takes only a part of the songs. */
export const prioText = (r: { priority: number; share: number }) => `P${r.priority}${r.share < 100 ? ` · ${r.share} %` : ''}`;
export function ruleText(r: Rule) {
  const when = r.repeat === 'once'
    ? new Date(`${r.date}T00:00`).toLocaleDateString('sk-SK', { weekday: 'short', day: 'numeric', month: 'numeric' })
    : (JSON.parse(r.days) as number[]).map((d) => DAYS[d - 1]).join(', ');
  return `${when} · ${hhmm(r.startMinute)} · ${r.lengthMin} min`;
}
