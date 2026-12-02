// Export: first the settings (size, frame rate, codec, quality or bitrate, sound), then it goes into the render
// queue. Below them, the project's recent exports: their progress, and their files for as long as the server keeps
// them (48 h), so the dialog can be closed while one renders and opened again to download it.
import React, { useCallback, useEffect, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faClosedCaptioning, faDownload, faFilm, faTrash, faXmark } from '@fortawesome/free-solid-svg-icons';
import { durationMs, toSrt, type ClipDoc } from '../doc';
import { api, clock, deleteRender, downloadRender, fileName, listRenders, saveBlob, type ExportOpts, type RenderJob } from './api';
import { Num, Section, Seg, Select } from './ui';
import type { Range } from './Timeline';

const KEY = 'tlis-strih-export';
const DEF: ExportOpts = { res: 1080, fps: 30, codec: 'h264', quality: 'rec', mbps: 12, abr: 192, range: null };
const loadOpts = (): ExportOpts => { try { return { ...DEF, ...JSON.parse(localStorage.getItem(KEY) ?? '{}'), range: null }; } catch { return DEF; } };

/** Mb/s a quality gives at 1080 × 1920, roughly (for the size estimate). */
const MBPS: Record<string, Record<string, number>> = { h264: { low: 5, rec: 11, high: 20 }, h265: { low: 3, rec: 7, high: 13 } };

const mb = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${(bytes / 1e6).toFixed(bytes >= 1e8 ? 0 : 1)} MB`);
const left = (at: number) => { const h = Math.max(0, (at - Date.now()) / 3_600_000); return h >= 1 ? `${Math.floor(h)} h` : `${Math.max(1, Math.round(h * 60))} min`; };

export function ExportDialog({ project, name, doc, assets, range, ready, before, onClose, onJob }: {
  project: number; name: string; doc: ClipDoc; assets: Record<string, string>; range: Range;
  /** false while the episode's audio is still loading */
  ready: boolean;
  /** save the project first */
  before: () => Promise<void>;
  onClose: () => void;
  /** a job started or changed (the top bar shows it) */
  onJob: (j: RenderJob | null) => void;
}) {
  const [o, setO] = useState<ExportOpts>(loadOpts);
  const [file, setFile] = useState(fileName(name));
  const [useRange, setUseRange] = useState(!!range);
  const [jobs, setJobs] = useState<RenderJob[] | null>(null);
  const [err, setErr] = useState('');
  const set = <K extends keyof ExportOpts>(k: K, v: ExportOpts[K]) => setO((x) => { const n = { ...x, [k]: v }; try { localStorage.setItem(KEY, JSON.stringify({ ...n, range: null })); } catch { /* private mode */ } return n; });

  const load = useCallback(() => listRenders(project).then((j) => { setJobs(j); setErr(''); onJob(j.find((x) => x.state === 'queued' || x.state === 'rendering') ?? null); }, (e: Error) => setErr(e.message)), [project, onJob]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const on = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on); }, [onClose]);
  const active = jobs?.some((j) => j.state === 'queued' || j.state === 'rendering');
  useEffect(() => { if (!active) return; const t = setInterval(load, 2000); return () => clearInterval(t); }, [active, load]);

  const audio = o.codec === 'mp3' || o.codec === 'wav';
  const lenMs = useRange && range ? range.b - range.a : durationMs(doc);
  const pixels = (o.res * o.res * 16 / 9) / (1080 * 1920);
  const vMbps = audio ? 0 : o.codec === 'prores' ? 220 * pixels * (o.fps / 30) : o.quality === 'custom' ? o.mbps : MBPS[o.codec][o.quality] * pixels * (0.6 + 0.4 * o.fps / 30);
  const aKbps = o.codec === 'wav' ? 1411 : o.codec === 'prores' ? 1536 : o.abr;
  const estimate = ((vMbps * 1e6 + aKbps * 1e3) / 8) * (lenMs / 1000);

  const start = async () => {
    try {
      await before();
      const opts: ExportOpts = { ...o, range: useRange && range ? [Math.round(range.a), Math.round(range.b)] : null };
      const job = await api<RenderJob>('/editor/api/render', { method: 'POST', json: { doc, name: file || fileName(name), project, opts, assets } });
      setJobs((list) => [job, ...(list ?? [])]);
      onJob(job);
    } catch (e) { setErr((e as Error).message); }
  };
  const remove = async (j: RenderJob) => { try { await deleteRender(j.id); load(); } catch (e) { setErr((e as Error).message); } };

  return (
    <div className="dialog-back" onMouseDown={onClose}>
      <div className="dialog export" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-head"><b>Export</b><button className="icon-btn" onClick={onClose} title="Zavrieť"><FontAwesomeIcon icon={faXmark} /></button></div>
        <div className="export-body">
          <div className="form">
            <label>Názov súboru<input className="field" value={file} onChange={(e) => setFile(e.target.value)} spellCheck={false} /></label>
            <label>Formát
              <Select value={o.codec} onChange={(v) => set('codec', v)} options={[
                { value: 'h264', label: 'MP4 · H.264 (všade sa prehrá)' }, { value: 'h265', label: 'MP4 · HEVC (menší súbor)' }, { value: 'prores', label: 'MOV · ProRes (na ďalší strih)' },
                { value: 'mp3', label: 'Len zvuk · MP3' }, { value: 'wav', label: 'Len zvuk · WAV' },
              ]} />
            </label>
            {!audio && (
              <div className="two">
                <label>Rozlíšenie<Select value={String(o.res) as '1080'} onChange={(v) => set('res', Number(v) as ExportOpts['res'])} options={[{ value: '540', label: '540 × 960' }, { value: '720', label: '720 × 1280' }, { value: '1080', label: '1080 × 1920' }, { value: '1440', label: '1440 × 2560' }] as { value: '1080'; label: string }[]} /></label>
                <label>Snímky<Select value={String(o.fps) as '30'} onChange={(v) => set('fps', Number(v) as ExportOpts['fps'])} options={[24, 25, 30, 50, 60].map((f) => ({ value: String(f), label: `${f} fps` })) as { value: '30'; label: string }[]} /></label>
              </div>
            )}
            {!audio && o.codec !== 'prores' && (
              <>
                <Section title="Kvalita" help="Odporúčaná stačí na Instagram. Vlastná = presný dátový tok videa v megabitoch za sekundu." />
                <Seg value={o.quality} onChange={(v) => set('quality', v)} options={[{ value: 'low', label: 'Nižšia' }, { value: 'rec', label: 'Odporúčaná' }, { value: 'high', label: 'Vyššia' }, { value: 'custom', label: 'Vlastná' }]} />
                {o.quality === 'custom' && <label>Dátový tok videa<Num value={o.mbps} min={1} max={80} step={1} unit="Mb/s" onChange={(v) => set('mbps', v)} /></label>}
              </>
            )}
            {o.codec !== 'wav' && o.codec !== 'prores' && (
              <label>Zvuk<Select value={String(o.abr) as '192'} onChange={(v) => set('abr', Number(v) as ExportOpts['abr'])} options={[128, 192, 256, 320].map((k) => ({ value: String(k), label: `${k} kb/s` })) as { value: '192'; label: string }[]} /></label>
            )}
            <Section title="Rozsah" help="Úsek vyznačíš na časovej osi klávesmi I (začiatok) a O (koniec)." />
            <Seg value={useRange && range ? 'part' : 'all'} onChange={(v) => setUseRange(v === 'part')} options={[{ value: 'all', label: `Celý klip · ${clock(durationMs(doc))}` }, { value: 'part', label: range ? `Úsek ${clock(range.a, true)}–${clock(range.b, true)}` : 'Úsek (I – O)', disabled: !range }]} />
            <div className="export-go">
              <span className="dim">≈ {mb(estimate)}{o.res === 1440 && !audio ? ' · pomalé' : ''}</span>
              <button className="btn" onClick={() => saveBlob(new Blob([toSrt(doc.captions)], { type: 'application/x-subrip;charset=utf-8' }), `${file || fileName(name)}.srt`)} disabled={!doc.captions.length} title="Titulky ako .srt"><FontAwesomeIcon icon={faClosedCaptioning} />SRT</button>
              <button className="btn-primary" onClick={start} disabled={!ready || !doc.tracks.length && !audio}><FontAwesomeIcon icon={faFilm} />Exportovať</button>
            </div>
          </div>
          <div className="export-list">
            <Section title="Exporty" help="Hotové súbory ostávajú na serveri 48 hodín, potom sa zmažú." />
            {err && <div className="warn">{err}</div>}
            {jobs && !jobs.length && <div className="dim small">Zatiaľ žiadne.</div>}
            {jobs?.map((j) => (
              <div key={j.id} className={`export-row ${j.state}`}>
                <div className="grow">
                  <div className="export-name">{j.name}</div>
                  <div className="dim small">{[j.label, j.size ? mb(j.size) : '', j.by, j.createdAt ? new Date(j.createdAt).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''].filter(Boolean).join(' · ')}</div>
                  {(j.state === 'queued' || j.state === 'rendering') && (
                    <div className="render"><span className="render-bar"><i style={{ width: `${Math.round(j.progress * 100)}%` }} /></span>{j.state === 'queued' ? `čaká (${j.waiting})` : j.step || `${Math.round(j.progress * 100)} %`}</div>
                  )}
                  {j.state === 'error' && <div className="bad small">{j.error}</div>}
                </div>
                {j.state === 'done' && <span className="dim small" title="Kým sa súbor zmaže">{j.expiresAt ? left(j.expiresAt) : ''}</span>}
                {j.state === 'done' && <button className="icon-btn" title="Stiahnuť" onClick={() => downloadRender(j).catch((e: Error) => setErr(e.message))}><FontAwesomeIcon icon={faDownload} /></button>}
                {j.state !== 'rendering' && <button className="icon-btn" title="Zmazať" onClick={() => remove(j)}><FontAwesomeIcon icon={faTrash} /></button>}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
