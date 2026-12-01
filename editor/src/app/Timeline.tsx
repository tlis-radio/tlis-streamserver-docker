// The timeline. One row per track (the top row is drawn on top), and the episode's audio as a waveform at the bottom.
// On the left of every row is the track's name (the pencil renames it) and a switch to hide it. A track holds any
// number of items one after another; the captions track holds one block per caption.
//
// An item is dragged to move it and pulled by its ends to change its length; on its track it stops at its
// neighbours, so two never overlap. Dragged up or down it goes to ANOTHER track (where there is room for it), and
// dragged above the top row it gets a new track of its own. Click or drag the ruler or the waveform to move the
// playhead; double-click empty space in the captions row for a new caption. Ctrl + wheel zooms. The scrollbar below
// is the editor's own.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faEye, faEyeSlash, faLayerGroup, faPen, faPlus, faSliders, faVolumeHigh } from '@fortawesome/free-solid-svg-icons';
import { ITEM_LABEL, MIN_MS, durationMs, findItem, isFree, mapItem, mapTrack, newTrack, resized, sorted, type ClipDoc, type Item, type Track } from '../doc';
import { ON_DARK, speakerColor } from '../remotion/parts';
import { clock } from './api';
import { ITEM_ICON } from './fields';
import { HScroll } from './ui';

/** 'audio' = the episode's audio (the bottom row); its id is always 'episode' */
export type Sel = { kind: 'caption' | 'item' | 'track' | 'audio'; id: string } | null;

interface Props {
  doc: ClipDoc; ms: number; playing: boolean; pps: number; sel: Sel; peaks: number[] | null;
  onSel: (s: Sel) => void;
  onSeek: (ms: number) => void;
  /** called once before a drag changes anything (one undo step per drag) */
  onMark: () => void;
  onLive: (fn: (d: ClipDoc) => ClipDoc) => void;
  onCommit: (fn: (d: ClipDoc) => ClipDoc) => void;
  onAddCaption: (ms: number) => void;
  onZoom: (factor: number) => void;
  /** choose (or change) the episode and the part of it */
  onPickSource: () => void;
}

type Mode = 'move' | 'left' | 'right';

/** The next free "Vrstva N". */
export function trackName(d: ClipDoc) {
  let n = 1;
  while (d.tracks.some((t) => t.name === `Vrstva ${n}`)) n++;
  return `Vrstva ${n}`;
}

/** Takes an item off its track and puts it on another at [start, end). Nothing changes when there is no room. */
export function moveToTrack(d: ClipDoc, itemId: string, trackId: string, start: number, end: number): ClipDoc {
  const hit = findItem(d, itemId);
  const to = d.tracks.find((t) => t.id === trackId);
  if (!hit || !to || to.kind !== 'items' || !isFree(to, start, end, itemId)) return d;
  const it: Item = { ...hit.item, start: Math.round(start), end: Math.round(end) };
  return { ...d, tracks: d.tracks.map((t) => (t.id === trackId ? { ...t, items: [...t.items.filter((i) => i.id !== itemId), it] } : t.id === hit.track.id ? { ...t, items: t.items.filter((i) => i.id !== itemId) } : t)) };
}

/** Item tracks with nothing left on them go away (after an item was dragged off its track). */
export const pruned = (d: ClipDoc): ClipDoc => (d.tracks.some((t) => t.kind === 'items' && !t.items.length) ? { ...d, tracks: d.tracks.filter((t) => t.kind !== 'items' || t.items.length) } : d);

function Bar({ start, end, pps, on, color, label, cls, onDown }: {
  start: number; end: number; pps: number; on: boolean; color?: string; label: string; cls: string; onDown: (mode: Mode, e: React.PointerEvent) => void;
}) {
  return (
    <div className={`bar-item ${cls}${on ? ' on' : ''}`} style={{ left: (start / 1000) * pps, width: Math.max(8, ((end - start) / 1000) * pps), ['--c' as string]: color ?? '#fff' }} onPointerDown={(e) => onDown('move', e)} title={label}>
      <div className="grip l" onPointerDown={(e) => onDown('left', e)} />
      <span>{label}</span>
      <div className="grip r" onPointerDown={(e) => onDown('right', e)} />
    </div>
  );
}

function Wave({ peaks, width, height }: { peaks: number[]; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const w = Math.min(16000, Math.max(1, Math.round(width)));
    cv.width = w; cv.height = height;
    const g = cv.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, w, height);
    g.fillStyle = '#ef4444';
    for (let x = 0; x < w; x += 3) {
      const v = peaks[Math.min(peaks.length - 1, Math.floor((x / w) * peaks.length))] ?? 0;
      const h = Math.max(2, v * (height - 6));
      g.fillRect(x, (height - h) / 2, 2, h);
    }
  }, [peaks, width, height]);
  return <canvas ref={ref} style={{ width, height }} />;
}

const PAD = 10; // space before 0:00, so the first block's grip is not on the edge

export const itemLabel = (i: Item) => (i.type === 'text' ? String(i.p.text ?? '').replace(/\s+/g, ' ') || 'Text'
  : i.type === 'image' || i.type === 'video' || i.type === 'audio' ? String(i.p.name ?? '') || ITEM_LABEL[i.type] : ITEM_LABEL[i.type]);
export const trackIcon = (t: Track) => (t.kind === 'captions' ? ITEM_ICON.captions : t.items.length && t.items.every((i) => i.type === t.items[0].type) ? ITEM_ICON[t.items[0].type] : faLayerGroup);

export function Timeline({ doc, ms, playing, pps, sel, peaks, onSel, onSeek, onMark, onLive, onCommit, onAddCaption, onZoom, onPickSource }: Props) {
  const dur = durationMs(doc);
  const width = (dur / 1000) * pps;
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const caps = useMemo(() => sorted(doc.captions), [doc.captions]);
  const rows = useMemo(() => [...doc.tracks].reverse(), [doc.tracks]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null); // the track an item is being dragged onto
  // how wide the column of names is: dragged by its right edge, remembered in this browser
  const [headW, setHeadW] = useState(() => { const v = Number(localStorage.getItem('tlis-strih-heads')); return v >= 110 && v <= 480 ? v : 180; });
  const resizeHeads = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX, w0 = headW;
    const move = (ev: PointerEvent) => setHeadW(Math.min(480, Math.max(110, w0 + ev.clientX - x0)));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setHeadW((w) => { try { localStorage.setItem('tlis-strih-heads', String(w)); } catch { /* private mode */ } return w; }); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  // what a drag reads while it runs (it outlives the render it started in)
  const now = useRef({ doc, pps });
  now.current = { doc, pps };

  const at = (clientX: number) => {
    const box = inner.current!.getBoundingClientRect();
    return Math.min(dur, Math.max(0, ((clientX - box.left - PAD) / pps) * 1000));
  };
  const scrub = useRef(false);
  const seek = {
    onPointerDown: (e: React.PointerEvent) => { if (e.button !== 0) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); scrub.current = true; onSeek(at(e.clientX)); },
    onPointerMove: (e: React.PointerEvent) => { if (scrub.current) onSeek(at(e.clientX)); },
    onPointerUp: () => { scrub.current = false; },
    onPointerCancel: () => { scrub.current = false; },
  };

  /** The row under the pointer: a track's id, 'above' (over the ruler: a new track on top), or null. */
  const rowAt = (y: number): string | null => {
    const list = Array.from(inner.current?.querySelectorAll<HTMLElement>('.tl-row[data-track]') ?? []);
    for (const el of list) { const r = el.getBoundingClientRect(); if (y >= r.top && y < r.bottom) return el.dataset.track ?? null; }
    return list.length && y < list[0].getBoundingClientRect().top ? 'above' : null;
  };

  /** Dragging a caption or an item. The listeners sit on the window, so the drag goes on while the item changes rows. */
  const begin = (what: 'caption' | 'item', id: string) => (mode: Mode, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    onSel({ kind: what, id });
    const d0 = now.current.doc;
    const src = what === 'caption' ? d0.captions.find((c) => c.id === id) : findItem(d0, id)?.item;
    if (!src) return;
    const st = { x: e.clientX, y: e.clientY, start: src.start, end: src.end, moved: false };
    const move = (ev: PointerEvent) => {
      if (!st.moved) { if (Math.abs(ev.clientX - st.x) < 3 && Math.abs(ev.clientY - st.y) < 8) return; st.moved = true; onMark(); }
      const { doc: d, pps: scale } = now.current;
      const total = durationMs(d);
      const dx = ((ev.clientX - st.x) / scale) * 1000;
      const len = st.end - st.start;
      // where its neighbours on the same row let it be
      const others = what === 'caption' ? d.captions.filter((c) => c.id !== id) : (findItem(d, id)?.track.items ?? []).filter((i) => i.id !== id);
      const cur = what === 'caption' ? d.captions.find((c) => c.id === id) : findItem(d, id)?.item;
      if (!cur) return;
      const lo = Math.max(0, ...others.filter((o) => o.end <= cur.start + 1).map((o) => o.end));
      const hi = Math.min(total, ...others.filter((o) => o.start >= cur.end - 1).map((o) => o.start));
      let s = st.start, en = st.end;
      if (mode === 'move') { s = Math.min(Math.max(st.start + dx, lo), hi - len); en = s + len; }
      else if (mode === 'left') s = Math.min(Math.max(st.start + dx, lo), st.end - MIN_MS);
      else en = Math.max(Math.min(st.end + dx, hi), st.start + MIN_MS);

      if (what === 'caption') return onLive((x) => ({ ...x, captions: x.captions.map((c) => (c.id === id ? resized(c, s, en) : c)) }));

      // an item moved up or down goes to the row under the pointer, at the time under the pointer
      const row = mode === 'move' ? rowAt(ev.clientY) : null;
      const here = findItem(d, id)!.track;
      const free = Math.min(Math.max(st.start + dx, 0), total - len);
      if (row === 'above' && !(d.tracks[d.tracks.length - 1].id === here.id && here.items.length === 1)) {
        setOver(null);
        return onLive((x) => { const t = newTrack(trackName(x)); return moveToTrack({ ...x, tracks: [...x.tracks, t] }, id, t.id, free, free + len); });
      }
      if (row && row !== 'above' && row !== here.id) {
        const to = d.tracks.find((t) => t.id === row);
        if (to?.kind === 'items') {
          setOver(row);
          if (isFree(to, free, free + len, id)) return onLive((x) => moveToTrack(x, id, row, free, free + len));
          return; // no room there at this time: it waits where it is
        }
      }
      setOver(null);
      onLive((x) => mapItem(x, id, (i) => ({ ...i, start: Math.round(s), end: Math.round(en) })));
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      setOver(null);
      if (st.moved && what === 'item') onLive(pruned);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };

  // while playing the playhead stays in view
  useEffect(() => {
    const el = scroller.current;
    if (!el || !playing) return;
    const x = (ms / 1000) * pps;
    if (x < el.scrollLeft + 40 || x > el.scrollLeft + el.clientWidth - 80) el.scrollLeft = Math.max(0, x - 120);
  }, [ms, pps, playing]);

  // Ctrl + wheel zooms (the browser would zoom the whole page, hence a listener that may cancel it)
  const zoom = useRef(onZoom);
  zoom.current = onZoom;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const on = (e: WheelEvent) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom.current(e.deltaY < 0 ? 1.2 : 1 / 1.2); } };
    el.addEventListener('wheel', on, { passive: false });
    return () => el.removeEventListener('wheel', on);
  }, []);

  const step = pps >= 120 ? 1 : pps >= 50 ? 2 : pps >= 24 ? 5 : 10;
  const ticks = Array.from({ length: Math.floor(dur / 1000 / step) + 1 }, (_, i) => i * step);

  return (
    <div className="tl" style={{ ['--heads' as string]: `${headW}px` }}>
      <div className="tl-body">
        {/* what each row is */}
        <div className="tl-heads">
          <div className="tl-head ruler-h" />
          {rows.map((t) => (
            <div key={t.id} className={`tl-head ${t.kind}${sel?.kind === 'track' && sel.id === t.id ? ' on' : ''}${t.hidden ? ' off' : ''}${over === t.id ? ' over' : ''}`} onClick={() => onSel({ kind: 'track', id: t.id })}>
              <FontAwesomeIcon icon={trackIcon(t)} className="tl-icon" />
              {renaming === t.id ? (
                <input autoFocus defaultValue={t.name} spellCheck={false} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.target.select()}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); e.stopPropagation(); }}
                  onBlur={(e) => { const v = e.target.value.trim(); if (renaming && v && v !== t.name) onCommit((d) => mapTrack(d, t.id, (x) => ({ ...x, name: v.slice(0, 40) }))); setRenaming(null); }} />
              ) : <span onDoubleClick={(e) => { e.stopPropagation(); setRenaming(t.id); }} title={t.name}>{t.name}</span>}
              <button type="button" className="quiet" title="Premenovať" onClick={(e) => { e.stopPropagation(); setRenaming(t.id); }}><FontAwesomeIcon icon={faPen} /></button>
              <button type="button" title={t.hidden ? 'Zobraziť vrstvu' : 'Skryť vrstvu'} onClick={(e) => { e.stopPropagation(); onCommit((d) => mapTrack(d, t.id, (x) => ({ ...x, hidden: !x.hidden }))); }}><FontAwesomeIcon icon={t.hidden ? faEyeSlash : faEye} /></button>
            </div>
          ))}
          <div className={`tl-head audio${sel?.kind === 'audio' ? ' on' : ''}`} onClick={() => onSel({ kind: 'audio', id: 'episode' })} title="Zvuk epizódy: klikni a vpravo sú titulky z prepisu, zmena úseku a ďalšie">
            <FontAwesomeIcon icon={faVolumeHigh} className="tl-icon" /><span>{doc.episode ? 'Zvuk epizódy' : 'Bez epizódy'}</span>
            <button type="button" title={doc.episode ? 'Zmeniť epizódu alebo úsek' : 'Pridať zvuk: vybrať epizódu a úsek'} onClick={(e) => { e.stopPropagation(); onPickSource(); }}><FontAwesomeIcon icon={doc.episode ? faSliders : faPlus} /></button>
          </div>
        </div>
        <div className="tl-resize" onPointerDown={resizeHeads} title="Potiahni: šírka stĺpca s názvami" />

        <div className="tl-scroll" ref={scroller}>
          <div className="tl-inner" ref={inner} style={{ width: width + PAD + 60 }}>
            <div className="ruler" {...seek}>
              {ticks.map((s) => <div key={s} className="tick" style={{ left: PAD + s * pps }}><span>{clock(s * 1000)}</span></div>)}
            </div>
            {rows.map((t) => {
              const items = sorted(t.items);
              return (
                <div key={t.id} data-track={t.id} className={`tl-row ${t.kind}${t.hidden ? ' off' : ''}${over === t.id ? ' over' : ''}`}
                  onPointerDown={(e) => { if (e.target === e.currentTarget) { onSel({ kind: 'track', id: t.id }); onSeek(at(e.clientX)); } }}
                  onDoubleClick={(e) => { if (t.kind === 'captions' && e.target === e.currentTarget) onAddCaption(at(e.clientX)); }}>
                  <div className="tl-lane" style={{ left: PAD, width }}>
                    {t.kind === 'captions' ? caps.map((c) => (
                      <Bar key={c.id} cls="cap" start={c.start} end={c.end} pps={pps} on={sel?.kind === 'caption' && sel.id === c.id} color={speakerColor(doc, c.speaker, ON_DARK)} label={c.text} onDown={begin('caption', c.id)} />
                    )) : items.map((it) => (
                      <Bar key={it.id} cls={`lay ${it.type}`} start={it.start} end={Math.min(it.end, dur)} pps={pps} on={sel?.kind === 'item' && sel.id === it.id} label={itemLabel(it)} onDown={begin('item', it.id)} />
                    ))}
                  </div>
                </div>
              );
            })}
            <div className={`tl-row audio${sel?.kind === 'audio' ? ' on' : ''}`} {...(doc.episode ? seek : {})} onPointerDown={(e) => { onSel({ kind: 'audio', id: 'episode' }); if (doc.episode) seek.onPointerDown(e); }}>
              <div className="tl-lane" style={{ left: PAD, width }}>
                {!doc.episode ? <span className="track-note">Klip nemá zvuk z epizódy. Pridáš ho tlačidlom + vľavo.</span>
                  : peaks ? <Wave peaks={peaks} width={width} height={40} /> : <span className="track-note">Načítavam zvuk…</span>}
              </div>
            </div>
            <div className="playhead" style={{ left: PAD + (ms / 1000) * pps }} />
          </div>
        </div>
      </div>
      <div className="tl-foot"><div className="tl-foot-pad" /><HScroll target={scroller} dep={`${pps}:${dur}`} /></div>
    </div>
  );
}
