'use client';
// A map you can move around in: drag the background to pan, wheel to zoom, drag a box to rearrange (remembered in this
// browser), click a box or a line to select it, double-click the background to fit everything. Lines carry dots while
// requests flow and a moving dash while sound flows, so the picture shows what is happening right now.
import { useEffect, useImperativeHandle, useRef } from 'react';

export type Health = 'ok' | 'bad' | 'idle' | 'unknown';
export interface GNode { id: string; x: number; y: number; w: number; h: number; label: string; sub: string; kind: 'container' | 'volume' | 'actor'; group?: string; health: Health; tag?: string }
export interface GEdge { id: string; from: string; to: string; kind: 'requests' | 'audio' | 'static'; health: Health; label: string; /** requests per minute right now-ish; drives how many dots travel */ rate: number }
export interface GGroup { id: string; label: string; sub: string }
export type Picked = { type: 'node' | 'edge'; id: string } | null;
export interface CanvasApi { fit: () => void; resetLayout: () => void }

const C = {
  bg: '#111827', group: 'rgba(31,41,55,0.45)', line: '#374151', node: '#1f2937', text: '#ffffff', sub: '#9ca3af', dim: '#6b7280',
  ok: '#22c55e', bad: '#ef4444', idle: '#6b7280', unknown: '#4b5563', req: '#3b82f6', audio: '#f59e0b', select: '#ef4444',
};
const FONT = '"Inter Variable", ui-sans-serif, system-ui, sans-serif';
const HEALTH: Record<Health, string> = { ok: C.ok, bad: C.bad, idle: C.idle, unknown: C.unknown };

type P = { x: number; y: number };
type Props = { nodes: GNode[]; edges: GEdge[]; groups: GGroup[]; picked: Picked; onPick: (p: Picked) => void; storageKey: string; ref?: React.Ref<CanvasApi> };

export default function InfraCanvas(props: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  latest.current = props;
  // everything the draw loop and the pointer handlers share lives in one ref, so nothing re-renders while dragging
  const s = useRef({
    view: { x: 0, y: 0, k: 1 }, size: { w: 0, h: 0 }, moved: new Map<string, P>(), touched: false, hover: null as Picked,
    drag: null as null | { kind: 'pan' | 'node'; id?: string; sx: number; sy: number; ox: number; oy: number; far: boolean },
  });

  const at = (n: GNode): P => s.current.moved.get(n.id) ?? { x: n.x, y: n.y };
  const bounds = () => {
    const ns = latest.current.nodes;
    if (!ns.length) return { x: 0, y: 0, w: 1, h: 1 };
    const x0 = Math.min(...ns.map((n) => at(n).x)) - 40, y0 = Math.min(...ns.map((n) => at(n).y)) - 60;
    const x1 = Math.max(...ns.map((n) => at(n).x + n.w)) + 40, y1 = Math.max(...ns.map((n) => at(n).y + n.h)) + 40;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  const fit = () => {
    const { size } = s.current, b = bounds();
    if (!size.w || !size.h) return;
    const k = Math.min(size.w / b.w, size.h / b.h, 1.3);
    s.current.view = { k, x: (size.w - b.w * k) / 2 - b.x * k, y: (size.h - b.h * k) / 2 - b.y * k };
  };
  useImperativeHandle(props.ref, () => ({
    fit: () => { s.current.touched = false; fit(); },
    resetLayout: () => { s.current.moved.clear(); try { localStorage.removeItem(props.storageKey); } catch { /* private mode */ } s.current.touched = false; fit(); },
  }));

  useEffect(() => {
    try { s.current.moved = new Map(Object.entries(JSON.parse(localStorage.getItem(props.storageKey) ?? '{}') as Record<string, P>)); } catch { /* keep defaults */ }
    const el = wrap.current!, cv = canvas.current!;
    const ctx = cv.getContext('2d')!;
    const st = s.current;

    const resize = () => {
      const r = el.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      st.size = { w: r.width, h: r.height };
      cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
      if (!st.touched) fit();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    // ---- geometry ----
    const toWorld = (e: { clientX: number; clientY: number }): P => {
      const r = cv.getBoundingClientRect();
      return { x: (e.clientX - r.left - st.view.x) / st.view.k, y: (e.clientY - r.top - st.view.y) / st.view.k };
    };
    const center = (n: GNode): P => ({ x: at(n).x + n.w / 2, y: at(n).y + n.h / 2 });
    /** where the line from this node's centre towards `to` leaves its box */
    const edgePoint = (n: GNode, to: P): P => {
      const c = center(n), dx = to.x - c.x, dy = to.y - c.y;
      if (!dx && !dy) return c;
      const t = Math.min(dx ? (n.w / 2 + 4) / Math.abs(dx) : Infinity, dy ? (n.h / 2 + 4) / Math.abs(dy) : Infinity);
      return { x: c.x + dx * t, y: c.y + dy * t };
    };
    const ends = (e: GEdge) => {
      const a = latest.current.nodes.find((n) => n.id === e.from), b = latest.current.nodes.find((n) => n.id === e.to);
      return a && b ? { a: edgePoint(a, center(b)), b: edgePoint(b, center(a)) } : null;
    };
    const hit = (p: P): Picked => {
      const { nodes, edges } = latest.current;
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i], q = at(n);
        if (p.x >= q.x && p.x <= q.x + n.w && p.y >= q.y && p.y <= q.y + n.h) return { type: 'node', id: n.id };
      }
      const tol = 8 / st.view.k;
      for (const e of edges) {
        const z = ends(e);
        if (!z) continue;
        const dx = z.b.x - z.a.x, dy = z.b.y - z.a.y, len2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((p.x - z.a.x) * dx + (p.y - z.a.y) * dy) / len2));
        if (Math.hypot(p.x - (z.a.x + dx * t), p.y - (z.a.y + dy * t)) < tol) return { type: 'edge', id: e.id };
      }
      return null;
    };

    // ---- drawing ----
    const box = (x: number, y: number, w: number, h: number, r: number) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
    const clip = (text: string, max: number) => {
      if (ctx.measureText(text).width <= max) return text;
      let t = text;
      while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
      return `${t}…`;
    };
    const same = (a: Picked, type: 'node' | 'edge', id: string) => a?.type === type && a.id === id;

    let raf = 0;
    const draw = (ms: number) => {
      raf = requestAnimationFrame(draw);
      if (document.hidden || !st.size.w) return;
      const { nodes, edges, groups, picked } = latest.current;
      const dpr = window.devicePixelRatio || 1, t = ms / 1000, { view } = st;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, st.size.w, st.size.h);
      ctx.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y);

      // hosts: a frame around whatever runs there
      for (const g of groups) {
        const mine = nodes.filter((n) => n.group === g.id);
        if (!mine.length) continue;
        const x0 = Math.min(...mine.map((n) => at(n).x)) - 26, y0 = Math.min(...mine.map((n) => at(n).y)) - 48;
        const x1 = Math.max(...mine.map((n) => at(n).x + n.w)) + 26, y1 = Math.max(...mine.map((n) => at(n).y + n.h)) + 26;
        box(x0, y0, x1 - x0, y1 - y0, 14);
        ctx.fillStyle = C.group; ctx.fill();
        ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.setLineDash([]); ctx.stroke();
        ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
        ctx.font = `700 14px ${FONT}`; ctx.fillStyle = C.text;
        ctx.fillText(g.label, x0 + 14, y0 + 20);
        const lw = ctx.measureText(g.label).width;
        ctx.font = `400 11px ${FONT}`; ctx.fillStyle = C.sub;
        ctx.fillText(clip(g.sub, x1 - x0 - lw - 40), x0 + 24 + lw, y0 + 21);
      }

      // lines
      for (const e of edges) {
        const z = ends(e);
        if (!z) continue;
        const on = same(picked, 'edge', e.id), over = same(st.hover, 'edge', e.id);
        const dx = z.b.x - z.a.x, dy = z.b.y - z.a.y, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
        const bad = e.health === 'bad';
        const color = on ? C.select : bad ? C.bad : e.kind === 'audio' && e.health === 'ok' ? C.audio : over ? C.sub : e.kind === 'static' ? C.unknown : C.dim;
        ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = on || over ? 2 : 1.25;
        // sound that is flowing is a moving dash; a dependency we do not measure is a still, dotted one
        if (e.kind === 'audio' && e.health === 'ok') { ctx.setLineDash([8, 6]); ctx.lineDashOffset = -t * 28; }
        else if (e.kind === 'static' || e.health === 'idle' || bad) { ctx.setLineDash([3, 5]); ctx.lineDashOffset = 0; }
        else ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(z.a.x, z.a.y); ctx.lineTo(z.b.x - ux * 6, z.b.y - uy * 6); ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(z.b.x, z.b.y); ctx.lineTo(z.b.x - ux * 9 - uy * 4.5, z.b.y - uy * 9 + ux * 4.5); ctx.lineTo(z.b.x - ux * 9 + uy * 4.5, z.b.y - uy * 9 - ux * 4.5); ctx.closePath(); ctx.fill();

        // requests: more of them, more dots on the way
        if (e.kind === 'requests' && e.rate > 0 && !bad) {
          const dots = Math.max(1, Math.min(7, Math.round(Math.log2(e.rate + 1))));
          ctx.fillStyle = C.req;
          for (let i = 0; i < dots; i++) {
            const f = (t * (70 / len) + i / dots) % 1;
            ctx.beginPath(); ctx.arc(z.a.x + dx * f, z.a.y + dy * f, 2.6, 0, Math.PI * 2); ctx.fill();
          }
        }

        if (e.label) {
          ctx.font = `${on ? 600 : 400} 10.5px ${FONT}`;
          const w = ctx.measureText(e.label).width + 10, mx = (z.a.x + z.b.x) / 2, my = (z.a.y + z.b.y) / 2;
          box(mx - w / 2, my - 8, w, 16, 4);
          ctx.fillStyle = C.bg; ctx.fill();
          ctx.fillStyle = on ? C.text : bad ? '#fca5a5' : C.sub; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(e.label, mx, my + 0.5);
        }
      }

      // boxes
      for (const n of nodes) {
        const p = at(n), on = same(picked, 'node', n.id), over = same(st.hover, 'node', n.id);
        const r = n.kind === 'actor' ? n.h / 2 : 8;
        box(p.x, p.y, n.w, n.h, r);
        ctx.fillStyle = n.kind === 'volume' ? C.bg : C.node; ctx.fill();
        ctx.lineWidth = on ? 2 : 1; ctx.strokeStyle = on ? C.select : over ? C.sub : C.line;
        ctx.setLineDash(n.kind === 'volume' ? [4, 4] : []); ctx.stroke(); ctx.setLineDash([]);
        // health: a bar on the left edge
        ctx.save(); box(p.x, p.y, n.w, n.h, r); ctx.clip();
        ctx.fillStyle = HEALTH[n.health]; ctx.fillRect(p.x, p.y, 4, n.h);
        ctx.restore();

        const left = p.x + (n.kind === 'actor' ? 20 : 14);
        ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        let tagW = 0;
        if (n.tag) { ctx.font = `600 11px ${FONT}`; ctx.fillStyle = n.health === 'bad' ? '#fca5a5' : '#93c5fd'; ctx.fillText(n.tag, p.x + n.w - 12, p.y + 20); tagW = ctx.measureText(n.tag).width + 8; }
        ctx.textAlign = 'left';
        ctx.font = `600 13px ${FONT}`; ctx.fillStyle = C.text;
        ctx.fillText(clip(n.label, n.w - (left - p.x) - 12 - tagW), left, p.y + 20);
        ctx.font = `400 11px ${FONT}`; ctx.fillStyle = C.sub;
        ctx.fillText(clip(n.sub, n.w - (left - p.x) - 12), left, p.y + 39);
      }
    };
    raf = requestAnimationFrame(draw);

    // ---- pointer ----
    const down = (e: PointerEvent) => {
      const h = hit(toWorld(e));
      const n = h?.type === 'node' ? latest.current.nodes.find((x) => x.id === h.id) : undefined;
      st.drag = n ? { kind: 'node', id: n.id, sx: e.clientX, sy: e.clientY, ox: at(n).x, oy: at(n).y, far: false }
        : { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: st.view.x, oy: st.view.y, far: false };
      cv.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      const d = st.drag;
      if (!d) { st.hover = hit(toWorld(e)); cv.style.cursor = st.hover ? 'pointer' : 'grab'; return; }
      const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
      if (!d.far && Math.hypot(dx, dy) < 4) return;
      d.far = true; st.touched = true; cv.style.cursor = 'grabbing';
      if (d.kind === 'pan') st.view = { ...st.view, x: d.ox + dx, y: d.oy + dy };
      else st.moved.set(d.id!, { x: Math.round(d.ox + dx / st.view.k), y: Math.round(d.oy + dy / st.view.k) });
    };
    const up = (e: PointerEvent) => {
      const d = st.drag;
      st.drag = null;
      if (!d) return;
      if (!d.far) latest.current.onPick(hit(toWorld(e)));
      else if (d.kind === 'node') { try { localStorage.setItem(latest.current.storageKey, JSON.stringify(Object.fromEntries(st.moved))); } catch { /* private mode */ } }
      cv.style.cursor = 'grab';
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      const k = Math.max(0.3, Math.min(3, st.view.k * Math.exp(-e.deltaY * 0.0015)));
      // keep the point under the cursor where it is
      st.view = { k, x: mx - ((mx - st.view.x) / st.view.k) * k, y: my - ((my - st.view.y) / st.view.k) * k };
      st.touched = true;
    };
    const dbl = (e: MouseEvent) => { if (!hit(toWorld(e))) { st.touched = false; fit(); } };
    cv.addEventListener('pointerdown', down);
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', wheel, { passive: false });
    cv.addEventListener('dblclick', dbl);
    return () => {
      cancelAnimationFrame(raf); ro.disconnect();
      cv.removeEventListener('pointerdown', down); cv.removeEventListener('pointermove', move); cv.removeEventListener('pointerup', up);
      cv.removeEventListener('pointercancel', up); cv.removeEventListener('wheel', wheel); cv.removeEventListener('dblclick', dbl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // new boxes (containers found on the host) change the bounds: fit again unless the user has moved the view
  useEffect(() => { if (!s.current.touched) fit(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [props.nodes.length]);

  return <div ref={wrap} className="absolute inset-0 overflow-hidden"><canvas ref={canvas} className="block w-full h-full touch-none" style={{ cursor: 'grab' }} /></div>;
}
