'use client';
// Upload with progress + drag & drop. Used by the Library screen and by a segment's song/jingle lists.
import { useCallback, useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCloudArrowUp } from '@fortawesome/free-solid-svg-icons';
import { CLIENT_ID, tokens, type Track } from './api';
import { resolveDuplicates, type Uploaded } from './duplicates';

export interface UploadItem { name: string; pct: number; err?: string }

// what the library takes: audio, and pictures and videos (material for clips)
const AUDIO = /\.(mp3|flac|ogg|opus|wav|m4a|aac|png|jpe?g|webp|gif|mp4|webm|mov)$/i;

function uploadOne(file: File, kind: Track['kind'], folder: string, onPct: (p: number) => void): Promise<Uploaded> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/tracks?kind=${kind}&name=${encodeURIComponent(file.name)}&folder=${encodeURIComponent(folder)}`);
    x.setRequestHeader('Authorization', `Bearer ${tokens.get()?.access_token ?? ''}`);
    x.setRequestHeader('X-Client', CLIENT_ID);
    x.upload.onprogress = (e) => e.lengthComputable && onPct(Math.round((e.loaded / e.total) * 100));
    x.onload = () => {
      if (x.status < 300) return resolve(JSON.parse(x.responseText) as Uploaded);
      try { reject(new Error(JSON.parse(x.responseText).error)); } catch { reject(new Error(`HTTP ${x.status}`)); }
    };
    x.onerror = () => reject(new Error('Sieťová chyba'));
    x.send(file);
  });
}

/** Uploads files one by one; returns the tracks to use: the new ones, or the existing ones picked instead of a duplicate. Non-audio files are reported, not sent. */
export function useUploader() {
  const [items, setItems] = useState<UploadItem[]>([]);
  const busy = items.some((i) => i.pct < 100 && !i.err);

  const upload = useCallback(async (files: File[], kind: Track['kind'], folder = ''): Promise<Track[]> => {
    const start = files.map((f) => ({ name: f.name, pct: 0, err: AUDIO.test(f.name) ? undefined : 'tento typ súboru knižnica neberie' }));
    setItems(start);
    const done: Uploaded[] = [];
    for (let i = 0; i < files.length; i++) {
      if (start[i].err) continue;
      const set = (p: Partial<UploadItem>) => setItems((q) => q.map((u, j) => (j === i ? { ...u, ...p } : u)));
      try { done.push(await uploadOne(files[i], kind, folder, (pct) => set({ pct }))); set({ pct: 100 }); }
      catch (e) { set({ err: (e as Error).message }); }
    }
    setItems((q) => q.filter((u) => u.err)); // keep only failures on screen
    return resolveDuplicates(done);
  }, []);

  return { items, busy, upload, clear: () => setItems([]) };
}

const hasFiles = (e: React.DragEvent) => [...e.dataTransfer.types].includes('Files');

/** Wraps an area: dropping audio files on it calls onFiles. Shows a dashed overlay while dragging files (not rows). */
export function DropZone({ onFiles, label, children, className = '' }: {
  onFiles: (files: File[]) => void; label: string; children: React.ReactNode; className?: string;
}) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  return (
    <div className={`relative ${className}`}
      onDragEnter={(e) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current++; setOver(true); }}
      onDragOver={(e) => { if (hasFiles(e)) e.preventDefault(); }}
      onDragLeave={(e) => { if (!hasFiles(e)) return; depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false); }}
      onDrop={(e) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current = 0; setOver(false); onFiles([...e.dataTransfer.files]); }}>
      {children}
      {over && (
        <div className="absolute inset-0 z-30 rounded-lg border-2 border-dashed border-red-500 bg-gray-900/85 flex flex-col items-center justify-center gap-2 pointer-events-none">
          <FontAwesomeIcon icon={faCloudArrowUp} className="text-2xl text-red-400" />
          <span className="text-sm font-medium text-white">{label}</span>
        </div>
      )}
    </div>
  );
}

/** Empty-state target: click to pick files, or drop them. */
export function DropTarget({ label, hint, onFiles }: { label: string; hint?: string; onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <button type="button" onClick={() => input.current?.click()}
      className="w-full border-2 border-dashed border-gray-600 hover:border-red-500 rounded-lg py-8 px-4 flex flex-col items-center gap-2 text-gray-400 hover:text-white transition">
      <FontAwesomeIcon icon={faCloudArrowUp} className="text-2xl" />
      <span className="text-sm font-medium">{label}</span>
      {hint && <span className="text-xs text-gray-500">{hint}</span>}
      <input ref={input} type="file" accept="audio/*" multiple hidden onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
    </button>
  );
}

export function UploadProgress({ items }: { items: UploadItem[] }) {
  if (!items.length) return null;
  return (
    <div className="space-y-1 mb-3">
      {items.map((u, i) => (
        <div key={`${u.name}-${i}`} className="flex items-center gap-3 text-xs">
          <span className="flex-1 truncate text-gray-200">{u.name}</span>
          {u.err ? <span className="text-red-400">{u.err}</span> : (
            <div className="w-32 h-1.5 bg-gray-700 rounded"><div className="h-1.5 bg-red-500 rounded transition-all" style={{ width: `${u.pct}%` }} /></div>
          )}
        </div>
      ))}
    </div>
  );
}

/** Lets the whole window accept a drop without the browser opening the file instead. */
export function usePreventWindowDrop() {
  useEffect(() => {
    const stop = (e: DragEvent) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); };
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => { window.removeEventListener('dragover', stop); window.removeEventListener('drop', stop); };
  }, []);
}
