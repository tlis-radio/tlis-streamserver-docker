// The timeline. One row per track (the top row is drawn on top), and the episode's audio as a waveform at the bottom.
// On the left of every row is the track's name with a switch to hide it. A track holds any number of items one after
// another; the captions track holds one block per caption.
// An item is dragged to move it and pulled by its ends to change its length; it stops at its neighbours, so two
// never overlap. Click or drag the ruler or the waveform to move the playhead; double-click empty space in the
// captions row for a new caption. Ctrl + wheel zooms. The scrollbar below is the editor's own.
import React, { memo, useEffect, useMemo, useRef } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faEye, faEyeSlash, faLayerGroup, faPen, faVolumeHigh } from '@fortawesome/free-solid-svg-icons';
import { ITEM_LABEL, MIN_MS, durationMs, mapItem, mapTrack, resized, sorted, type ClipDoc, type Item, type Track } from '../doc';
import { ON_DARK, speakerColor } from '../remotion/parts';
import { clock } from './api';
import { ITEM_ICON } from './fields';
import { HScroll } from './ui';

export type Sel = { kind: 'caption' | 'item' | 'track'; id: string } | null;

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

/** Something with a start and an end on the timeline. `onRange` gets the new stretch while it is dragged. */
const Bar = memo(function Bar({ start, end, lo, hi, pps, on, color, label, cls, onPick, onMark, onRange }: {
  start: number; end: number; lo: number; hi: number; pps: number; on: boolean; color?: string; label: string; cls: string;
  onPick: () => void; onMark: () => void; onRange: (start: number, end: number) => void;
}) {
  const drag = useRef<{ mode: Mode; x: number; start: number; end: number; moved: boolean } | null>(null);
  const down = (mode: Mode) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, x: e.clientX, start, end, moved: false };
    onPick();
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved) { if (Math.abs(e.clientX - d.x) < 3) return; d.moved = true; onMark(); }
    const dx = ((e.clientX - d.x) / pps) * 1000;
    const len = d.end - d.start;
    if (d.mode === 'move') { const s = Math.min(Math.max(d.start + dx, lo), hi - len); onRange(s, s + len); }
    else if (d.mode === 'left') onRange(Math.min(Math.max(d.start + dx, lo), d.end - MIN_MS), d.end);
    else onRange(d.start, Math.max(Math.min(d.end + dx, hi), d.start + MIN_MS));
  };
  const up = () => { drag.current = null; };
  const h = { onPointerMove: move, onPointerUp: up, onPointerCancel: up };
  return (
    <div className={`bar-item ${cls}${on ? ' on' : ''}`} style={{ left: (start / 1000) * pps, width: Math.max(8, ((end - start) / 1000) * pps), ['--c' as string]: color ?? '#fff' }} onPointerDown={down('move')} {...h} title={label}>
      <div className="grip l" onPointerDown={down('left')} {...h} />
      <span>{label}</span>
      <div className="grip r" onPointerDown={down('right')} {...h} />
    </div>
  );
});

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
  : i.type === 'image' || i.type === 'video' || i.type === 'audio' ? String(i.p.asset ?? '').replace(/^[a-f0-9]{8}-/, '') || ITEM_LABEL[i.type] : ITEM_LABEL[i.type]);
export const trackIcon = (t: Track) => (t.kind === 'captions' ? ITEM_ICON.captions : t.items.length && t.items.every((i) => i.type === t.items[0].type) ? ITEM_ICON[t.items[0].type] : faLayerGroup);

export function Timeline({ doc, ms, playing, pps, sel, peaks, onSel, onSeek, onMark, onLive, onCommit, onAddCaption, onZoom, onPickSource }: Props) {
  const dur = durationMs(doc);
  const width = (dur / 1000) * pps;
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const caps = useMemo(() => sorted(doc.captions), [doc.captions]);
  const rows = useMemo(() => [...doc.tracks].reverse(), [doc.tracks]);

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
    <div className="tl">
      <div className="tl-body">
        {/* what each row is */}
        <div className="tl-heads">
          <div className="tl-head ruler-h" />
          {rows.map((t) => (
            <div key={t.id} className={`tl-head ${t.kind}${sel?.kind === 'track' && sel.id === t.id ? ' on' : ''}${t.hidden ? ' off' : ''}`} onClick={() => onSel({ kind: 'track', id: t.id })}>
              <FontAwesomeIcon icon={trackIcon(t)} className="tl-icon" />
              <span>{t.name}</span>
              <button type="button" title={t.hidden ? 'Zobraziť stopu' : 'Skryť stopu'} onClick={(e) => { e.stopPropagation(); onCommit((d) => mapTrack(d, t.id, (x) => ({ ...x, hidden: !x.hidden }))); }}><FontAwesomeIcon icon={t.hidden ? faEyeSlash : faEye} /></button>
            </div>
          ))}
          <div className="tl-head audio" onClick={onPickSource} title="Vybrať epizódu a úsek">
            <FontAwesomeIcon icon={faVolumeHigh} className="tl-icon" /><span>{doc.episode ? 'Zvuk epizódy' : 'Bez epizódy'}</span>
            <button type="button"><FontAwesomeIcon icon={faPen} /></button>
          </div>
        </div>

        <div className="tl-scroll" ref={scroller}>
          <div className="tl-inner" ref={inner} style={{ width: width + PAD + 60 }}>
            <div className="ruler" {...seek}>
              {ticks.map((s) => <div key={s} className="tick" style={{ left: PAD + s * pps }}><span>{clock(s * 1000)}</span></div>)}
            </div>
            {rows.map((t) => {
              const items = sorted(t.items);
              return (
                <div key={t.id} className={`tl-row ${t.kind}${t.hidden ? ' off' : ''}`}
                  onPointerDown={(e) => { if (e.target === e.currentTarget) { onSel({ kind: 'track', id: t.id }); onSeek(at(e.clientX)); } }}
                  onDoubleClick={(e) => { if (t.kind === 'captions' && e.target === e.currentTarget) onAddCaption(at(e.clientX)); }}>
                  <div className="tl-lane" style={{ left: PAD, width }}>
                    {t.kind === 'captions' ? caps.map((c, i) => (
                      <Bar key={c.id} cls="cap" start={c.start} end={c.end} pps={pps} on={sel?.kind === 'caption' && sel.id === c.id} color={speakerColor(doc, c.speaker, ON_DARK)} label={c.text}
                        lo={i ? caps[i - 1].end : 0} hi={i < caps.length - 1 ? caps[i + 1].start : dur}
                        onPick={() => onSel({ kind: 'caption', id: c.id })} onMark={onMark}
                        onRange={(s, e) => onLive((d) => ({ ...d, captions: d.captions.map((x) => (x.id === c.id ? resized(x, s, e) : x)) }))} />
                    )) : items.map((it, i) => (
                      <Bar key={it.id} cls={`lay ${it.type}`} start={it.start} end={Math.min(it.end, dur)} pps={pps} on={sel?.kind === 'item' && sel.id === it.id} label={itemLabel(it)}
                        lo={i ? items[i - 1].end : 0} hi={i < items.length - 1 ? items[i + 1].start : dur}
                        onPick={() => onSel({ kind: 'item', id: it.id })} onMark={onMark}
                        onRange={(s, e) => onLive((d) => mapItem(d, it.id, (x) => ({ ...x, start: Math.round(s), end: Math.round(e) })))} />
                    ))}
                  </div>
                </div>
              );
            })}
            <div className="tl-row audio" {...(doc.episode ? seek : {})}>
              <div className="tl-lane" style={{ left: PAD, width }}>
                {!doc.episode ? <span className="track-note">Klip nemá zvuk z epizódy. Vyber epizódu a úsek ceruzkou vľavo.</span>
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
