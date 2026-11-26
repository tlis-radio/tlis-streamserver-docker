'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, dur, tokens, type Me, type Track } from './api';

export default function LibraryView({ me }: { me: Me }) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [kind, setKind] = useState<'song' | 'jingle'>('song');
  const [filter, setFilter] = useState('');
  const [queue, setQueue] = useState<{ name: string; pct: number; err?: string }[]>([]);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(() => api<Track[]>('/api/tracks').then(setTracks).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);

  /** XHR for upload progress; the body is the raw file (streamed to disk on the server). */
  const uploadOne = (file: File, i: number) => new Promise<void>((resolve) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/tracks?kind=${kind}&name=${encodeURIComponent(file.name)}`);
    x.setRequestHeader('Authorization', `Bearer ${tokens.get()?.access_token ?? ''}`);
    x.upload.onprogress = (e) => setQueue((q) => q.map((u, j) => j === i ? { ...u, pct: Math.round((e.loaded / e.total) * 100) } : u));
    x.onload = () => {
      const err = x.status >= 300 ? (() => { try { return JSON.parse(x.responseText).error; } catch { return `HTTP ${x.status}`; } })() : undefined;
      setQueue((q) => q.map((u, j) => j === i ? { ...u, pct: 100, err } : u));
      resolve();
    };
    x.onerror = () => { setQueue((q) => q.map((u, j) => j === i ? { ...u, err: 'Sieťová chyba' } : u)); resolve(); };
    x.send(file);
  });

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files];
    setQueue(list.map((f) => ({ name: f.name, pct: 0 })));
    for (let i = 0; i < list.length; i++) await uploadOne(list[i], i);
    await load();
    setQueue((q) => q.filter((u) => u.err));
    if (input.current) input.current.value = '';
  };

  const patch = async (t: Track, body: Partial<Track>) => { await api(`/api/tracks/${t.id}`, { method: 'PATCH', json: body }); load(); };
  const remove = async (t: Track) => {
    if (!confirm(`Zmazať „${t.title}“? Zmizne aj zo všetkých segmentov.`)) return;
    await api(`/api/tracks/${t.id}`, { method: 'DELETE' }); load();
  };

  const f = filter.toLowerCase();
  const shown = tracks.filter((t) => t.kind === kind && (!f || `${t.title} ${t.artist ?? ''}`.toLowerCase().includes(f)));

  return (
    <>
      <h1>Knižnica</h1>
      <p className="sub">Skladby a jingle na streamserveri. Názov a interpret sa načítajú z tagov súboru.</p>
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="row between">
          <div className="row">
            <button className={`chip ${kind === 'song' ? 'on' : ''}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => setKind('song')}>Skladby · {tracks.filter((t) => t.kind === 'song').length}</button>
            <button className={`chip ${kind === 'jingle' ? 'on' : ''}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => setKind('jingle')}>Jingle · {tracks.filter((t) => t.kind === 'jingle').length}</button>
            <input className="input" placeholder="Hľadať…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
          <label className="btn primary">
            + Nahrať {kind === 'song' ? 'skladby' : 'jingle'}
            <input ref={input} type="file" accept="audio/*" multiple hidden onChange={(e) => upload(e.target.files)} />
          </label>
        </div>
        {queue.length > 0 && (
          <div className="stack" style={{ marginTop: 12, gap: 4 }}>
            {queue.map((u) => (
              <div key={u.name} className="row small">
                <span style={{ flex: 1 }}>{u.name}</span>
                {u.err ? <span className="err">{u.err}</span> : <span className="muted">{u.pct} %</span>}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="card">
        <table>
          <thead><tr><th>#</th><th>Názov</th><th>Interpret</th><th>Dĺžka</th><th>Naposledy</th><th /></tr></thead>
          <tbody>
            {shown.map((t) => {
              const mine = me.manageAll || t.uploadedBy === me.id;
              return (
                <tr key={t.id}>
                  <td className="muted">{t.id}</td>
                  <td>{mine ? <Inline value={t.title} onSave={(v) => patch(t, { title: v })} /> : t.title}</td>
                  <td>{mine ? <Inline value={t.artist ?? ''} onSave={(v) => patch(t, { artist: v || null })} /> : t.artist}</td>
                  <td className="muted">{dur(t.durationSec)}</td>
                  <td className="muted small">{t.lastPlayedAt ? new Date(t.lastPlayedAt).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'nehrala'}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{mine && <>
                    <button className="btn ghost" title="Presunúť medzi skladby/jingle" onClick={() => patch(t, { kind: t.kind === 'song' ? 'jingle' : 'song' })}>⇄</button>
                    <button className="btn ghost" onClick={() => remove(t)}>✕</button>
                  </>}</td>
                </tr>
              );
            })}
            {!shown.length && <tr><td colSpan={6} className="muted">Nič tu nie je.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Inline({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input className="input" style={{ background: 'transparent', borderColor: 'transparent', width: '100%' }} value={v}
      onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSave(v)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
  );
}
