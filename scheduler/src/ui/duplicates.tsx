'use client';
// After an upload: files that are in the library already, or look like it. One window for the whole batch; for each
// file you pick the existing track or keep the new one.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { api, dur, type Track } from './api';
import { TrackTitle } from './controls';
import { toast } from './dialogs';
import { PlayButton, PreviewBar } from './preview';

export interface Duplicate { match: 'exact' | 'close'; track: Track; segments: string[] }
export type Uploaded = Track & { duplicates?: Duplicate[] };
interface Ask { files: Uploaded[]; done: (picked: Map<number, number>) => void }

let ask: Ask | null = null;
const subs = new Set<() => void>();
const set = (a: Ask | null) => { ask = a; subs.forEach((f) => f()); };

/** Asks about the files that have duplicates. Returns the tracks to use: a replaced file is deleted again. */
export async function resolveDuplicates(done: Uploaded[]): Promise<Track[]> {
  const files = done.filter((t) => t.duplicates?.length);
  if (!files.length) return done;
  const picked = await new Promise<Map<number, number>>((res) => set({ files, done: res })); // new id → existing id
  const failed = new Set<number>();
  for (const id of picked.keys()) {
    try { await api(`/api/tracks/${id}`, { method: 'DELETE' }); } catch (e) { failed.add(id); toast((e as Error).message, 'err'); }
  }
  const known = new Map<number, Track>(done.flatMap((t) => [t, ...(t.duplicates ?? []).map((d) => d.track)]).map((t) => [t.id, t]));
  // the same file twice in one batch: the second one may point at the first, which was replaced itself
  const final = (id: number): number => { const to = failed.has(id) ? undefined : picked.get(id); return to == null || to === id ? id : final(to); };
  return [...new Set(done.map((t) => final(t.id)))].map((id) => known.get(id)!);
}

/** Mounted once at the top of the app. */
export function DuplicateHost() {
  const a = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => ask, () => null);
  return a ? createPortal(<DuplicateWindow key={a.files[0].id} ask={a} />, document.body) : null;
}

function DuplicateWindow({ ask: { files, done } }: { ask: Ask }) {
  // exact: the existing one is preselected; close: the new one, it may well be another song
  const [pick, setPick] = useState(() => new Map(files.map((f) => [f.id, f.duplicates![0].match === 'exact' ? f.duplicates![0].track.id : f.id])));
  const finish = () => { set(null); done(new Map([...pick].filter(([a, b]) => a !== b))); };
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') e.stopPropagation(); }; // needs an answer; keep the drawer below open
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  const row = (f: Uploaded, t: Track, label: string, note?: string) => {
    const on = pick.get(f.id) === t.id;
    return (
      <div key={t.id} role="radio" aria-checked={on} tabIndex={0} onClick={() => setPick(new Map(pick).set(f.id, t.id))}
        onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setPick(new Map(pick).set(f.id, t.id)); } }}
        className={`flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer border transition ${on ? 'bg-gray-700 border-red-500' : 'bg-gray-700/40 border-transparent hover:bg-gray-700'}`}>
        <PlayButton track={t} />
        <div className="min-w-0 flex-1">
          <TrackTitle track={t} />
          <div className="text-xs text-gray-400 truncate">{[t.artist, note].filter(Boolean).join(' · ')}</div>
          <PreviewBar track={t} />
        </div>
        <span className="text-xs text-gray-400 tabular-nums">{dur(t.durationSec)}</span>
        <span className={`text-xs w-28 text-right ${on ? 'text-white font-medium' : 'text-gray-500'}`}>{label}</span>
      </div>
    );
  };
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 fade-in" />
      <div role="dialog" aria-modal className="relative w-full max-w-xl max-h-[85vh] flex flex-col bg-gray-800 border border-gray-700 rounded-xl shadow-2xl pop-in">
        <div className="overflow-y-auto p-5 space-y-5">
          {files.map((f) => (
            <section key={f.id} role="radiogroup" className="space-y-1.5">
              <h2 className="text-sm font-semibold text-white">{f.duplicates![0].match === 'exact' ? 'Táto skladba už existuje' : 'Mysleli ste túto?'}</h2>
              {f.duplicates!.map((d) => row(f, d.track, 'Použiť existujúcu', d.segments.length ? `v bloku: ${d.segments.join(', ')}` : undefined))}
              {row(f, f, 'Nahrať aj tak', 'nový súbor')}
            </section>
          ))}
        </div>
        <div className="flex justify-end p-4 border-t border-gray-700"><button autoFocus className="btn-primary" onClick={finish}>Hotovo</button></div>
      </div>
    </div>
  );
}
