// Talking to the curator and to the editor's own server, with the curator's login.
//
// There is no login here. The editor is served under the curator's address, so it reads the very same localStorage
// entry the curator keeps its CMS tokens in. Logged in there = logged in here; logged out there = locked here at once
// (the browser tells every page of the same address when that entry changes, see onLoginChange).
//
// An expired token is refreshed in ONE place, because Directus refresh tokens are single-use and two pages refreshing
// at the same time would log each other out: inside the curator's frame the curator page does it and this page just
// reads the result; as a page of its own it refreshes under a browser lock.
import type { ClipDoc, SrcSentence } from '../doc';

const KEY = 'tlis-curator-auth';
type Tokens = { access_token: string; refresh_token: string };

export const tokens = {
  get: (): Tokens | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Tokens | null; } catch { return null; } },
};
export const embedded = window.parent !== window;

/** Calls back when the curator logs in or out (in this or any other tab). */
export function onLoginChange(fn: () => void) {
  const on = (e: StorageEvent) => { if (e.key === KEY || e.key === null) fn(); };
  window.addEventListener('storage', on);
  return () => window.removeEventListener('storage', on);
}

function askCurator(): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean) => { window.removeEventListener('message', on); clearTimeout(timer); resolve(ok && !!tokens.get()); };
    const on = (e: MessageEvent) => { if (e.origin === window.location.origin && (e.data as { type?: string } | null)?.type === 'tlis-editor-refreshed') done(!!(e.data as { ok?: boolean }).ok); };
    const timer = setTimeout(() => done(false), 12_000);
    window.addEventListener('message', on);
    window.parent.postMessage({ type: 'tlis-editor-refresh' }, window.location.origin);
  });
}

async function refreshHere(stale: string): Promise<boolean> {
  const run = async () => {
    const t = tokens.get();
    if (!t) return false;
    if (t.access_token !== stale) return true; // another tab already did it
    const r = await fetch('/api/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: t.refresh_token }) });
    if (!r.ok) { localStorage.removeItem(KEY); return false; }
    localStorage.setItem(KEY, JSON.stringify(await r.json()));
    return true;
  };
  return navigator.locks ? navigator.locks.request('tlis-curator-refresh', run) : run();
}

let refreshing: Promise<boolean> | null = null;
function refresh(stale: string) {
  refreshing ??= (embedded ? askCurator() : refreshHere(stale)).finally(() => { refreshing = null; });
  return refreshing;
}

export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

/** fetch with the login; one retry after a refresh when the token has expired. */
export async function authFetch(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const t = tokens.get();
  const headers = new Headers(init.headers);
  if (t) headers.set('Authorization', `Bearer ${t.access_token}`);
  const r = await fetch(path, { ...init, headers });
  if (r.status === 401 && retry && t && await refresh(t.access_token)) return authFetch(path, init, false);
  return r;
}

const errorOf = (r: Response) => r.json().then((j: { error?: string }) => j.error || `HTTP ${r.status}`, () => `HTTP ${r.status}`);

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) { headers.set('Content-Type', 'application/json'); body = JSON.stringify(init.json); }
  const r = await authFetch(path, { ...init, headers, body });
  if (!r.ok) throw new ApiError(r.status, await errorOf(r));
  return (r.status === 204 ? undefined : await r.json()) as T;
}

// ---------- what the curator returns ----------

export interface Me { id: string; name: string; allowed: boolean; manageAll: boolean; admin: boolean; roleName: string | null; cmsUrl?: string }
/** A file of the curator's library (GET /api/tracks?all=1): audio, and pictures and videos kept for clips. */
export interface LibTrack { id: number; kind: 'song' | 'jingle' | 'recording' | 'image' | 'video'; title: string; artist: string | null; folder: string; file: string; durationSec: number; previewUrl: string }
/** A file of the CMS (Directus /files). */
export interface CmsFile { id: string; title: string | null; filename_download: string | null; type: string | null; filesize: string | number | null; duration: number | null; width: number | null; height: number | null }
export interface ProjectRow {
  id: number; name: string; folder: string; episodeId: string | null; template: string; ownerId: string | null; ownerName: string | null; updatedByName: string | null;
  updatedByAgent: boolean; createdAt: number; updatedAt: number; episodeTitle: string | null; durationMs: number; captions: number;
}
export interface Project {
  id: number; name: string; folder: string; doc: ClipDoc; ownerId: string | null; ownerName: string | null; updatedAt: number;
  updatedByName: string | null; updatedByAgent: boolean;
}
export interface ArchiveRow { id: string; title: string; show: string | null; date: string | null; durationSec: number; transcript: { status: string } | null }
export interface TranscriptData {
  episode: { id: string; title: string; show: string | null; durationSec: number };
  speakerNames: Record<string, string>;
  sentences: SrcSentence[];
}

export const loadTranscript = (episodeId: string) => api<TranscriptData>(`/api/transcribe/${encodeURIComponent(episodeId)}`);

// ---------- the editor's own server ----------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The clip's audio as a local (blob) address. The first time for an episode the server fetches the whole of it, so this can take a while. */
export async function loadAudio(episodeId: string, from: number, to: number, alive: () => boolean, denoise = false): Promise<string | null> {
  const q = new URLSearchParams({ episode: episodeId, from: String(from), to: String(to) });
  if (denoise) q.set('denoise', '1');
  for (let i = 0; i < 400 && alive(); i++) {
    const r = await authFetch(`/editor/api/audio?${q}`);
    if (r.status === 200) return URL.createObjectURL(await r.blob());
    if (r.status !== 202) throw new ApiError(r.status, await errorOf(r));
    await sleep(1500);
  }
  return null;
}

export interface RenderJob {
  id: string; state: 'queued' | 'rendering' | 'done' | 'error'; progress: number; error: string | null; name: string; waiting: number;
  /** what the render does before the frames, e.g. "Pripravujem videá 1/4" */
  step?: string;
  /** older servers do not send these */
  by?: string; createdAt?: number; project?: number | null; label?: string; size?: number | null; expiresAt?: number;
}
/** What the export dialog asks for (server.mjs cleanOpts). */
export interface ExportOpts { res: 540 | 720 | 1080 | 1440; fps: 24 | 25 | 30 | 50 | 60; codec: 'h264' | 'h265' | 'prores' | 'mp3' | 'wav'; quality: 'low' | 'rec' | 'high' | 'custom'; mbps: number; abr: 128 | 192 | 256 | 320; range: [number, number] | null }
export const listRenders = (project: number) => api<RenderJob[]>(`/editor/api/render?project=${project}`);
export const deleteRender = (id: string) => api(`/editor/api/render/${id}`, { method: 'DELETE' });

export async function downloadRender(job: RenderJob) {
  const r = await authFetch(`/editor/api/render/${job.id}/file`);
  if (!r.ok) throw new ApiError(r.status, await errorOf(r));
  saveBlob(await r.blob(), job.name);
}

export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

export const clock = (ms: number, tenths = false) => {
  const t = Math.max(0, ms);
  const m = Math.floor(t / 60_000), s = Math.floor(t / 1000) % 60;
  return `${m}:${String(s).padStart(2, '0')}${tenths ? `.${Math.floor((t % 1000) / 100)}` : ''}`;
};
export const fileName = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._ -]+/g, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'klip';
