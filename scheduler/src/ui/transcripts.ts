'use client';
// Prepisovňa: what the API returns, and the small formatting helpers its screens share.
import { api, tokens } from './api';
import type { Tone } from './kit';

export interface TSummary {
  status: 'running' | 'done' | 'failed'; model: string; vad: string | null; speakers: boolean | null; durationSec: number; speechSec: number; progressSec: number; workSec: number;
  words: number; revision: number; worker: string | null; error: string | null; startedAt: number; finishedAt: number | null; stalled: boolean;
}
export interface ArchiveRow {
  id: string; title: string; show: string | null; showSlug: string | null; date: string | null; durationSec: number; audioId: string;
  transcript: TSummary | null; queued: number | null; highlights: number; edits: number; extractedAt: number | null; extractedBy: string | null;
}
export interface QueueItem { episodeId: string; title: string; show: string | null; durationSec: number; auto: boolean; addedBy: string | null; running: boolean }
export interface ActiveJob extends TSummary { episodeId: string; title: string; show: string | null; last: { text: string; startMs: number }[] }
export interface WorkerInfo { name: string; lastSeen: number; device: string; threads: number; state: string; pct?: number; online: boolean }
export interface Overview {
  paused: boolean; model: string; models: string[]; vad: string; speakers: boolean; workers: WorkerInfo[]; syncedAt: number; syncError: string | null; canControl: boolean;
  stats: { episodes: number; done: number; failed: number; totalSec: number; doneSec: number; workSec: number; speechSec: number; speed: number | null; etaSec: number | null; words: number; highlights: number; extracted: number };
  active: ActiveJob[]; queue: QueueItem[];
  /** missing in the light answer (?light=1): the caller keeps the list it has */
  episodes?: ArchiveRow[];
}

/** [text, startMs, endMs, confidence 0..100] */
export type Word = [string, number, number, number];
export interface Sentence { idx: number; startMs: number; endMs: number; text: string; words: Word[]; speaker: string | null; editedAt?: number | null; editedBy?: string | null }
export type HighlightKind = 'joke' | 'punchline' | 'quote' | 'moment';
/** new = just found, approved = worth a clip, used = a clip was made, rejected = not good after all (kept, so it is not found again) */
export type HighlightState = 'new' | 'approved' | 'used' | 'rejected';
export interface Highlight {
  id: number; episodeId: string; startMs: number; endMs: number; text: string; kind: HighlightKind; status: HighlightState; tags: string[]; note: string | null;
  createdBy: string | null; createdByName: string | null; createdAt: number; title: string; show: string | null;
}
export interface TranscriptData {
  episode: { id: string; title: string; show: string | null; showSlug: string | null; date: string | null; audioId: string | null; durationSec: number; extractedAt: number | null; extractedBy: string | null };
  transcript: TSummary | null; queued: boolean; speakerNames: Record<string, string>; sentences: Sentence[]; highlights: Highlight[];
}
export interface SearchHit { episodeId: string; title: string | null; show: string | null; date: string | null; idx: number; startMs: number; endMs: number; text: string }

export const KINDS: { value: HighlightKind; label: string; tone: Tone }[] = [
  { value: 'joke', label: 'Vtip', tone: 'yellow' },
  { value: 'punchline', label: 'Pointa', tone: 'orange' },
  { value: 'quote', label: 'Hláška', tone: 'blue' },
  { value: 'moment', label: 'Moment', tone: 'purple' },
];
export const kindOf = (k: string) => KINDS.find((x) => x.value === k) ?? KINDS[2];
export const STATES: { value: HighlightState; label: string; tone: Tone }[] = [
  { value: 'new', label: 'Nový', tone: 'blue' },
  { value: 'approved', label: 'Schválený', tone: 'green' },
  { value: 'used', label: 'Použitý', tone: 'gray' },
  { value: 'rejected', label: 'Zamietnutý', tone: 'gray' },
];
export const stateOf = (s: string) => STATES.find((x) => x.value === s) ?? STATES[0];
/** still to be dealt with: these are the ones a list shows by default */
export const isOpen = (h: { status: string }) => h.status === 'new' || h.status === 'approved';

export const MODEL_LABEL: Record<string, string> = { 'large-v3-turbo': 'large-v3-turbo (rýchly)', 'large-v3': 'large-v3 (presnejší, 3× pomalší)' };
export const VAD_LABEL: Record<string, string> = { sensitive: 'Reč: citlivo (aj cez hudbu)', strict: 'Reč: prísne (len čistá reč)', off: 'Reč: všetko (bez preskakovania)' };
/** One colour per voice, so a dialogue reads at a glance. */
export const SPEAKER_TONES = ['text-sky-300', 'text-amber-300', 'text-emerald-300', 'text-fuchsia-300', 'text-orange-300', 'text-teal-300', 'text-rose-300', 'text-indigo-300'];
/** S0 is the station's jingle: grey, it is nobody of the episode */
export const speakerTone = (s: string) => s === 'S0' ? 'text-gray-500' : SPEAKER_TONES[(Math.max(1, Number(s.slice(1)) || 1) - 1) % SPEAKER_TONES.length];

/** 3725 → "1:02:05", 185 → "3:05" */
export const hms = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
};
export const clockMs = (ms: number) => hms(ms / 1000);
/** 93600 → "1 d 2 h", 5400 → "1 h 30 min" */
export const span = (sec: number) => {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ${m % 60} min` : `${Math.floor(h / 24)} d ${h % 24} h`;
};
export const hours = (sec: number) => `${(sec / 3600).toLocaleString('sk-SK', { maximumFractionDigits: sec < 36_000 ? 1 : 0 })} h`;
/** audio seconds per second of work: 0.8 = slower than real time */
export const speedText = (v: number | null | undefined) => (v ? `${v.toLocaleString('sk-SK', { maximumFractionDigits: v < 10 ? 2 : 0 })}×` : '—');
export const speedOf = (t: { workSec: number; durationSec: number; progressSec: number; status: string }) =>
  (t.workSec > 0 ? (t.status === 'done' ? t.durationSec : t.progressSec) / t.workSec : null);
export const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
export const dayOf = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('sk-SK', { day: 'numeric', month: 'numeric', year: 'numeric' }) : '');

export const EXPORTS: { value: string; label: string; hint: string }[] = [
  { value: 'srt-words', label: 'SRT po slovách', hint: 'jeden titulok = jedno slovo' },
  { value: 'srt-sentences', label: 'SRT po vetách', hint: 'jeden titulok = jedna veta' },
  { value: 'vtt', label: 'WebVTT', hint: 'vety, pre webový prehrávač' },
  { value: 'json', label: 'JSON', hint: 'všetko: vety aj každé slovo s časom' },
  { value: 'txt', label: 'Text', hint: 'čistý text s časmi' },
];

/** Saves an export as a file (the request needs the login header, so a plain link would not do). */
export async function downloadTranscript(episodeId: string, format: string) {
  await api('/api/me'); // refreshes the login when it has run out
  const r = await fetch(`/api/transcribe/${encodeURIComponent(episodeId)}?format=${format}`, { headers: { Authorization: `Bearer ${tokens.get()?.access_token ?? ''}` } });
  if (!r.ok) throw new Error(await r.json().then((j) => j.error as string).catch(() => `HTTP ${r.status}`));
  const name = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? `tlis-${episodeId}.${format}`;
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
