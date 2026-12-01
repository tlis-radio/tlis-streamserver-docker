// The timeline: a ruler, the clip's audio as a waveform, and one block per caption. A block is dragged to move it and
// pulled by its ends to make it longer or shorter; it stops at its neighbours, so captions never overlap.
// Click or drag on the ruler or the waveform to move the playhead; double-click empty space to add a caption there.
import React, { memo, useEffect, useMemo, useRef } from 'react';
import { MIN_CAPTION_MS, durationMs, moved, resized, sorted, type Caption, type ClipDoc } from '../doc';
import { ON_DARK, speakerColor } from '../remotion/parts';
import { clock } from './api';

interface Props {
  doc: ClipDoc; ms: number; playing: boolean; pps: number; selected: string | null; peaks: number[] | null;
  onSelect: (id: string | null) => void;
  onSeek: (ms: number) => void;
  /** called once before a drag changes anything (one undo step per drag) */
  onMark: () => void;
  onLive: (fn: (d: ClipDoc) => ClipDoc) => void;
  onAdd: (ms: number) => void;
}

type Mode = 'move' | 'left' | 'right';

const Block = memo(function Block({ c, color, pps, on, lo, hi, onSelect, onMark, onLive }: {
  c: Caption; color: string; pps: number; on: boolean; lo: number; hi: number;
  onSelect: Props['onSelect']; onMark: Props['onMark']; onLive: Props['onLive'];
}) {
  const drag = useRef<{ mode: Mode; x: number; c: Caption; moved: boolean } | null>(null);
  const down = (mode: Mode) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, x: e.clientX, c, moved: false };
    onSelect(c.id);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = ((e.clientX - d.x) / pps) * 1000;
    if (!d.moved) { if (Math.abs(e.clientX - d.x) < 3) return; d.moved = true; onMark(); }
    const len = d.c.end - d.c.start;
    let next: Caption;
    if (d.mode === 'move') next = moved(d.c, Math.min(Math.max(d.c.start + dx, lo), hi - len));
    else if (d.mode === 'left') next = resized(d.c, Math.min(Math.max(d.c.start + dx, lo), d.c.end - MIN_CAPTION_MS), d.c.end);
    else next = resized(d.c, d.c.start, Math.max(Math.min(d.c.end + dx, hi), d.c.start + MIN_CAPTION_MS));
    onLive((doc) => ({ ...doc, captions: doc.captions.map((x) => (x.id === next.id ? next : x)) }));
  };
  const up = () => { drag.current = null; };
  return (
    <div className={`block${on ? ' on' : ''}`} style={{ left: (c.start / 1000) * pps, width: Math.max(6, ((c.end - c.start) / 1000) * pps), borderTopColor: color }}
      onPointerDown={down('move')} onPointerMove={move} onPointerUp={up} onPointerCancel={up} title={c.text}>
      <div className="grip l" onPointerDown={down('left')} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      <span>{c.text}</span>
      <div className="grip r" onPointerDown={down('right')} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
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
      const h = Math.max(2, v * (height - 4));
      g.fillRect(x, (height - h) / 2, 2, h);
    }
  }, [peaks, width, height]);
  return <canvas ref={ref} style={{ width, height }} />;
}

export function Timeline({ doc, ms, playing, pps, selected, peaks, onSelect, onSeek, onMark, onLive, onAdd }: Props) {
  const dur = durationMs(doc);
  const width = (dur / 1000) * pps;
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const caps = useMemo(() => sorted(doc.captions), [doc.captions]);

  const at = (clientX: number) => {
    const box = inner.current!.getBoundingClientRect();
    return Math.min(dur, Math.max(0, ((clientX - box.left - 12) / pps) * 1000));
  };
  const scrub = useRef(false);
  const seekDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scrub.current = true;
    onSeek(at(e.clientX));
  };
  const seekMove = (e: React.PointerEvent) => { if (scrub.current) onSeek(at(e.clientX)); };
  const seekUp = () => { scrub.current = false; };

  // while playing the playhead stays in view
  useEffect(() => {
    const el = scroller.current;
    if (!el || !playing) return;
    const x = (ms / 1000) * pps;
    if (x < el.scrollLeft + 40 || x > el.scrollLeft + el.clientWidth - 80) el.scrollLeft = Math.max(0, x - 120);
  }, [ms, pps, playing]);

  const step = pps >= 120 ? 1 : pps >= 50 ? 2 : pps >= 24 ? 5 : 10;
  const ticks = Array.from({ length: Math.floor(dur / 1000 / step) + 1 }, (_, i) => i * step);

  return (
    <div className="timeline" ref={scroller}>
      <div className="timeline-inner" ref={inner} style={{ width: width + 80 }}>
        <div className="ruler" onPointerDown={seekDown} onPointerMove={seekMove} onPointerUp={seekUp} onPointerCancel={seekUp}>
          {ticks.map((s) => <div key={s} className="tick" style={{ left: s * pps }}><span>{clock(s * 1000)}</span></div>)}
        </div>
        <div className="track audio" style={{ width }} onPointerDown={seekDown} onPointerMove={seekMove} onPointerUp={seekUp} onPointerCancel={seekUp}>
          {peaks ? <Wave peaks={peaks} width={width} height={44} /> : <span className="track-note">Načítavam zvuk…</span>}
        </div>
        <div className="track captions" style={{ width }} onPointerDown={(e) => { if (e.target === e.currentTarget) { onSelect(null); onSeek(at(e.clientX)); } }}
          onDoubleClick={(e) => { if (e.target === e.currentTarget) onAdd(at(e.clientX)); }}>
          {caps.map((c, i) => (
            <Block key={c.id} c={c} pps={pps} on={c.id === selected} color={speakerColor(doc, c.speaker, ON_DARK)}
              lo={i ? caps[i - 1].end : 0} hi={i < caps.length - 1 ? caps[i + 1].start : dur} onSelect={onSelect} onMark={onMark} onLive={onLive} />
          ))}
        </div>
        <div className="playhead" style={{ left: (ms / 1000) * pps }} />
      </div>
    </div>
  );
}
