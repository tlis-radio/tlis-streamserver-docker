// Editing right in the preview: a click picks what is under the pointer, and the picked thing gets a frame with a
// dot in each corner. Drag the frame to move it (it catches on the middle of the picture, with a guide line), drag a
// dot to make it bigger or smaller around its centre. Everything here is in video pixels; `scale` is how many screen
// pixels one of them is.
import React, { useRef, useState } from 'react';
import { HEIGHT, WIDTH, type Box } from '../doc';

const SNAP = 14; // video px
const LINES_X = [WIDTH / 2];
const LINES_Y = [HEIGHT / 2];

export function StageEdit({ scale, box, rot, onPickAt, onMark, onMove, onScale }: {
  scale: number; box: Box | null; rot: number;
  /** a click on the picture outside the frame, in video pixels */
  onPickAt: (x: number, y: number) => void;
  /** once, before a drag changes anything */
  onMark: () => void;
  /** the frame's centre while it is dragged */
  onMove: (x: number, y: number) => void;
  /** how many times bigger than when the drag began */
  onScale: (f: number) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: 'move' | 'scale'; px: number; py: number; x: number; y: number; d0: number; cx: number; cy: number; moved: boolean } | null>(null);
  const [guide, setGuide] = useState<{ x?: number; y?: number }>({});

  const start = (mode: 'move' | 'scale') => (e: React.PointerEvent) => {
    if (e.button !== 0 || !box || !root.current) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const r = root.current.getBoundingClientRect();
    const cx = r.left + box.x * scale, cy = r.top + box.y * scale;
    drag.current = { mode, px: e.clientX, py: e.clientY, x: box.x, y: box.y, d0: Math.max(4, Math.hypot(e.clientX - cx, e.clientY - cy)), cx, cy, moved: false };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved) { if (Math.hypot(e.clientX - d.px, e.clientY - d.py) < 3) return; d.moved = true; onMark(); }
    if (d.mode === 'scale') return onScale(Math.max(0.05, Math.hypot(e.clientX - d.cx, e.clientY - d.cy) / d.d0));
    let x = d.x + (e.clientX - d.px) / scale, y = d.y + (e.clientY - d.py) / scale;
    const g: { x?: number; y?: number } = {};
    if (!e.altKey) { // Alt = no catching
      for (const l of LINES_X) if (Math.abs(x - l) < SNAP) { x = l; g.x = l; }
      for (const l of LINES_Y) if (Math.abs(y - l) < SNAP) { y = l; g.y = l; }
    }
    setGuide(g);
    onMove(Math.round(x), Math.round(y));
  };
  const end = () => { drag.current = null; setGuide({}); };
  const h = { onPointerMove: move, onPointerUp: end, onPointerCancel: end };

  return (
    <div className="edit" ref={root} onPointerDown={(e) => {
      if (e.button !== 0 || !root.current) return;
      const r = root.current.getBoundingClientRect();
      onPickAt((e.clientX - r.left) / scale, (e.clientY - r.top) / scale);
    }}>
      {guide.x != null && <div className="guide v" style={{ left: guide.x * scale }} />}
      {guide.y != null && <div className="guide h" style={{ top: guide.y * scale }} />}
      {box && (
        <div className="frame" style={{ left: (box.x - box.w / 2) * scale, top: (box.y - box.h / 2) * scale, width: box.w * scale, height: box.h * scale, transform: `rotate(${rot}deg)` }} onPointerDown={start('move')} {...h}>
          {(['tl', 'tr', 'bl', 'br'] as const).map((c) => <i key={c} className={`dot ${c}`} onPointerDown={start('scale')} {...h} />)}
        </div>
      )}
    </div>
  );
}
