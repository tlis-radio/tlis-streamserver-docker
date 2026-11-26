'use client';
// One shared preview player for the whole app: play a track from roughly a third in (songs) or from the start
// (jingles), stop with the same button, seek on the row's bar. Starting another track stops the previous one.
import { useSyncExternalStore } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faPlay, faStop } from '@fortawesome/free-solid-svg-icons';
import type { Track } from './api';

type State = { id: number | null; pos: number; dur: number };
let state: State = { id: null, pos: 0, dur: 0 };
let audio: HTMLAudioElement | null = null;
const subs = new Set<() => void>();
const emit = (s: Partial<State>) => { state = { ...state, ...s }; subs.forEach((f) => f()); };

function el() {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = 'none';
  audio.addEventListener('timeupdate', () => emit({ pos: audio!.currentTime, dur: audio!.duration || state.dur }));
  audio.addEventListener('ended', () => emit({ id: null, pos: 0 }));
  audio.addEventListener('error', () => emit({ id: null, pos: 0 }));
  return audio;
}

export function play(t: Track) {
  if (!t.previewUrl) return;
  const a = el();
  if (state.id === t.id) { a.pause(); emit({ id: null, pos: 0 }); return; }
  a.src = t.previewUrl;
  const from = t.kind === 'song' && t.durationSec > 60 ? Math.floor(t.durationSec / 3) : 0;
  emit({ id: t.id, pos: from, dur: t.durationSec });
  const start = () => { a.currentTime = from; a.play().catch(() => emit({ id: null })); };
  if (from) a.addEventListener('loadedmetadata', start, { once: true }); else start();
  if (from) a.load();
}

export function seek(frac: number) {
  if (!audio || state.id == null || !state.dur) return;
  audio.currentTime = Math.max(0, Math.min(1, frac)) * state.dur;
}

export function usePreview() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state, () => state);
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function PlayButton({ track }: { track: Track }) {
  const p = usePreview();
  const on = p.id === track.id;
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); play(track); }} title={on ? 'Zastaviť' : 'Vypočuť ukážku'}
      className={`w-7 h-7 flex-shrink-0 rounded-full flex items-center justify-center text-[10px] transition ${on ? 'bg-red-600 text-white' : 'bg-gray-600 text-gray-200 hover:bg-red-600 hover:text-white'}`}>
      <FontAwesomeIcon icon={on ? faStop : faPlay} className={on ? '' : 'ml-0.5'} />
    </button>
  );
}

/** Thin seek bar + time, only while this track is playing. */
export function PreviewBar({ track }: { track: Track }) {
  const p = usePreview();
  if (p.id !== track.id || !p.dur) return null;
  return (
    <div className="flex items-center gap-2 mt-1">
      <div className="flex-1 h-1 bg-gray-600 rounded cursor-pointer" onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect(); seek((e.clientX - r.left) / r.width);
      }}>
        <div className="h-1 bg-red-500 rounded" style={{ width: `${(p.pos / p.dur) * 100}%` }} />
      </div>
      <span className="text-[10px] text-gray-400 tabular-nums">{mmss(p.pos)} / {mmss(p.dur)}</span>
    </div>
  );
}
