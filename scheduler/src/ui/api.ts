'use client';
// Browser side: keeps the CMS tokens in localStorage, refreshes once on 401.

export interface StreamInfo { name: string; title: string; isMain: boolean; defaultSegmentId: number; roleIds: string[]; canProgram: boolean; canEditDefault: boolean }
export interface Me { id: string; name: string; email: string | null; roleName: string | null; admin: boolean; allowed: boolean; manageAll: boolean; viewIps: boolean; streams: StreamInfo[]; cmsUrl?: string }
export interface Track {
  /** image and video are material for clips (Strih): listed only by the Library screen, never offered for the programme */
  id: number; kind: 'song' | 'jingle' | 'recording' | 'image' | 'video'; title: string; artist: string | null; genres: string[]; folder: string; tags: string[];
  file: string; durationSec: number; lastPlayedAt: number | null; uploadedBy: string | null; uploaderName?: string | null; createdAt: number; previewUrl?: string;
}
export interface Folder { path: string; tracks: number; createdBy: string | null }
export interface Segment {
  id: number; name: string; color: string; ownerId: string | null; ownerName: string | null; isDefault: boolean; defaultOf: string | null;
  jingleEvery: number; startJingleId: number | null; endJingleId: number | null; songIds: number[]; jingleIds: number[];
  /** playlist = a normal segment; single = one file dropped on the calendar; live = marker for a studio broadcast. Only playlists show in Segments. */
  kind: BlockKind; trackId: number | null; episodeId: string | null;
  /** shuffle = a normal segment; sequence = a Zostava: `slots` play in order, `seqLoop` = after the last slot start over (else stop) */
  orderMode: 'shuffle' | 'sequence'; seqLoop: boolean; slots: Slot[];
}
export type BlockKind = 'playlist' | 'single' | 'live';
/** One slot of a Zostava: `count` songs/jingles from a segment, or one fixed file. */
export interface Slot { type: 'segment' | 'track'; segmentId: number | null; pick: 'song' | 'jingle'; count: number; trackId: number | null }
export interface Rule {
  id: number; segmentId: number; stream: string; name: string; days: string; date: string | null; startMinute: number; lengthMin: number;
  repeat: 'weekly' | 'once'; priority: number; expiresAt: number | null; punctual: boolean;
}
export interface Occurrence { key: string; ruleId: number; ruleName: string; segmentId: number; priority: number; start: number; end: number; kind?: BlockKind }
export interface LiveSession { id: number; input: 'studio' | 'extra'; start: number; end: number; running: boolean }
export interface CmsEpisode { id: string; title: string; date: string | null; hasAudio: boolean; durationSec: number | null }
/** Hours the station is authorised to air shows; day is the ISO weekday 1 = Mon .. 7 = Sun. */
export interface BroadcastWindow { id?: number; day: number; startMinute: number; endMinute: number }

/** True when [startMinute, startMinute + lengthMin) on that weekday is not fully inside one authorised window. */
export function outsideWindows(windows: BroadcastWindow[], day: number, startMinute: number, lengthMin: number) {
  return !windows.some((w) => w.day === day && startMinute >= w.startMinute && startMinute + lengthMin <= w.endMinute);
}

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

export async function login(email: string, password: string) {
  const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? 'Prihlásenie zlyhalo.');
  tokens.set(j);
}

// ---- formatting ----
export const DAYS = ['Po', 'Ut', 'St', 'Št', 'Pi', 'So', 'Ne'];
export const hhmm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export const parseHhmm = (s: string) => { const [h, m] = s.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
export const dur = (sec: number) => sec >= 3600 ? `${Math.floor(sec / 3600)}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
export const clock = (ms: number) => new Date(ms).toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' });
export function ruleText(r: Rule) {
  const when = r.repeat === 'once'
    ? new Date(`${r.date}T00:00`).toLocaleDateString('sk-SK', { weekday: 'short', day: 'numeric', month: 'numeric' })
    : (JSON.parse(r.days) as number[]).map((d) => DAYS[d - 1]).join(', ');
  return `${when} · ${hhmm(r.startMinute)} · ${r.lengthMin} min`;
}
