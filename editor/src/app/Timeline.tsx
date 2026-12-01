// The timeline. One row per layer (the top row is the layer drawn on top), and the clip's audio as a waveform at
// the bottom. On the left of every row is what the layer is, with a switch to hide it. The captions row holds one
// block per caption; every other layer is one bar: when it comes on and when it goes off.
// A block or bar is dragged to move it and pulled by its ends to change its length; captions stop at their
// neighbours, so they never overlap. Click or drag the ruler or the waveform to move the playhead; double-click
// empty space in the captions row for a new caption. Ctrl + wheel zooms. The scrollbar below is the editor's own.
import React, { memo, useEffect, useMemo, useRef } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faEye, faEyeSlash, faVolumeHigh } from '@fortawesome/free-solid-svg-icons';
import { MIN_CAPTION_MS, durationMs, resized, sorted, type ClipDoc, type Layer } from '../doc';
import { ON_DARK, speakerColor } from '../remotion/parts';
import { clock } from './api';
import { LAYER_ICON } from './fields';
import { HScroll } from './ui';

export type Sel = { kind: 'caption' | 'layer'; id: string } | null;

interface Props {
  doc: ClipDoc; ms: number; playing: boolean; pps: number; sel: Sel; peaks: number[] | null;
  onSel: (s: Sel) => void;
  onSeek: (ms: number) => void;
  /** called once before a drag changes anything (one undo step per drag) */
  onMark: () => void;
  onLive: (fn: (d: ClipDoc) => ClipDoc) => void;
  onCommit: (fn: (d: ClipDoc) => ClipDoc) => void;
  onAdd: (ms: number) => void;
  onZoom: (factor: number) => void;
}

type Mode = 'move' | 'left' | 'right';

/** Something with a start and an end on the timeline. `onRange` gets the new stretch while it is dragged. */
const Bar = memo(function Bar({ start, end, lo, hi, pps, on, dim, color, label, cls, onPick, onMark, onRange }: {
  start: number; end: number; lo: number; hi: number; pps: number; on: boolean; dim?: boolean; color: string; label: string; cls: string;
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
    else if (d.mode === 'left') onRange(Math.min(Math.max(d.start + dx, lo), d.end - MIN_CAPTION_MS), d.end);
    else onRange(d.start, Math.max(Math.min(d.end + dx, hi), d.start + MIN_CAPTION_MS));
  };
  const up = () => { drag.current = null; };
  const h = { onPointerMove: move, onPointerUp: up, onPointerCancel: up };
  return (
    <div className={`bar-item ${cls}${on ? ' on' : ''}${dim ? ' dim' : ''}`} style={{ left: (start / 1000) * pps, width: Math.max(8, ((end - start) / 1000) * pps), ['--c' as string]: color }} onPointerDown={down('move')} {...h} title={label}>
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

export function Timeline({ doc, ms, playing, pps, sel, peaks, onSel, onSeek, onMark, onLive, onCommit, onAdd, onZoom }: Props) {
  const dur = durationMs(doc);
  const width = (dur / 1000) * pps;
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const caps = useMemo(() => sorted(doc.captions), [doc.captions]);
  const rows = useMemo(() => [...doc.layers].reverse(), [doc.layers]);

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
    const on = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom.current(e.deltaY < 0 ? 1.2 : 1 / 1.2); }
    };
    el.addEventListener('wheel', on, { passive: false });
    return () => el.removeEventListener('wheel', on);
  }, []);

  const step = pps >= 120 ? 1 : pps >= 50 ? 2 : pps >= 24 ? 5 : 10;
  const ticks = Array.from({ length: Math.floor(dur / 1000 / step) + 1 }, (_, i) => i * step);
  const setLayer = (id: string, fn: (l: Layer) => Layer, how: 'live' | 'commit' = 'live') => (how === 'live' ? onLive : onCommit)((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? fn(l) : l)) }));

  return (
    <div className="tl">
      <div className="tl-body">
        {/* what each row is */}
        <div className="tl-heads">
          <div className="tl-head ruler-h" />
          {rows.map((l) => (
            <div key={l.id} className={`tl-head ${l.type}${sel?.kind === 'layer' && sel.id === l.id ? ' on' : ''}${l.hidden ? ' off' : ''}`} onClick={() => onSel({ kind: 'layer', id: l.id })}>
              <FontAwesomeIcon icon={LAYER_ICON[l.type]} className="tl-icon" />
              <span>{l.name}</span>
              <button type="button" title={l.hidden ? 'Zobraziť vrstvu' : 'Skryť vrstvu'} onClick={(e) => { e.stopPropagation(); setLayer(l.id, (x) => ({ ...x, hidden: !x.hidden }), 'commit'); }}><FontAwesomeIcon icon={l.hidden ? faEyeSlash : faEye} /></button>
            </div>
          ))}
          <div className="tl-head audio"><FontAwesomeIcon icon={faVolumeHigh} className="tl-icon" /><span>Zvuk epizódy</span></div>
        </div>

        <div className="tl-scroll" ref={scroller}>
          <div className="tl-inner" ref={inner} style={{ width: width + PAD + 60 }}>
            <div className="ruler" {...seek}>
              {ticks.map((s) => <div key={s} className="tick" style={{ left: PAD + s * pps }}><span>{clock(s * 1000)}</span></div>)}
            </div>
            {rows.map((l) => (l.type === 'captions' ? (
              <div key={l.id} className={`tl-row captions${l.hidden ? ' off' : ''}`}
                onPointerDown={(e) => { if (e.target === e.currentTarget) { onSel({ kind: 'layer', id: l.id }); onSeek(at(e.clientX)); } }}
                onDoubleClick={(e) => { if (e.target === e.currentTarget) onAdd(at(e.clientX)); }}>
                <div className="tl-lane" style={{ left: PAD, width }}>
                  {caps.map((c, i) => (
                    <Bar key={c.id} cls="cap" start={c.start} end={c.end} pps={pps} on={sel?.kind === 'caption' && sel.id === c.id} color={speakerColor(doc, c.speaker, ON_DARK)} label={c.text}
                      lo={i ? caps[i - 1].end : 0} hi={i < caps.length - 1 ? caps[i + 1].start : dur}
                      onPick={() => onSel({ kind: 'caption', id: c.id })} onMark={onMark}
                      onRange={(s, e) => onLive((d) => ({ ...d, captions: d.captions.map((x) => (x.id === c.id ? resized(x, s, e) : x)) }))} />
                  ))}
                </div>
              </div>
            ) : (
              <div key={l.id} className={`tl-row${l.hidden ? ' off' : ''}`} onPointerDown={(e) => { if (e.target === e.currentTarget) onSel({ kind: 'layer', id: l.id }); }}>
                <div className="tl-lane" style={{ left: PAD, width }}>
                  <Bar cls={`lay ${l.type}`} start={l.start} end={Math.min(l.end, dur)} lo={0} hi={dur} pps={pps} on={sel?.kind === 'layer' && sel.id === l.id} color="#6b7280"
                    label={l.type === 'text' ? String(l.p.text ?? l.name) : l.name} onPick={() => onSel({ kind: 'layer', id: l.id })} onMark={onMark}
                    onRange={(s, e) => setLayer(l.id, (x) => ({ ...x, start: Math.round(s), end: Math.round(e) }))} />
                </div>
              </div>
            )))}
            <div className="tl-row audio" {...seek}>
              <div className="tl-lane" style={{ left: PAD, width }}>
                {peaks ? <Wave peaks={peaks} width={width} height={40} /> : <span className="track-note">Načítavam zvuk…</span>}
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
