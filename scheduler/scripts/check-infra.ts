// Checks the hand-drawn map in src/ui/infra.ts: every line has only right angles, no line runs through a box, no two
// lines share a stretch, no two boxes overlap. Also counts where lines cross (allowed, but fewer is better).
//   node scripts/check-infra.ts        (Node 24 runs TypeScript directly)
import { NODES, EDGES } from '../src/ui/infra.ts';
import { routePoints, type P } from '../src/ui/infraRoute.ts';

const W = 200, H = 58;
const box = (id: string) => { const n = NODES.find((x) => x.id === id); if (!n) throw new Error(`edge to unknown box ${id}`); return { x: n.x, y: n.y, w: W, h: H }; };
type Seg = { edge: string; a: P; b: P; horizontal: boolean };
const segs: Seg[] = [];
const problems: string[] = [];

for (let i = 0; i < NODES.length; i++) for (let j = i + 1; j < NODES.length; j++) {
  const a = NODES[i], b = NODES[j];
  if (a.x < b.x + W && b.x < a.x + W && a.y < b.y + H && b.y < a.y + H) problems.push(`boxes overlap: ${a.id} and ${b.id}`);
}
const ids = new Set<string>();
for (const e of EDGES) { if (ids.has(e.id)) problems.push(`duplicate edge id ${e.id}`); ids.add(e.id); }

for (const e of EDGES) {
  const pts = routePoints(box(e.from), box(e.to), e);
  if (pts.length !== ({ h: 2, v: 2, hv: 3, vh: 3, hvh: 4, vhv: 4 } as Record<string, number>)[e.route ?? 'h']) problems.push(`${e.id}: the route bent (its ends do not face each other)`);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (a.x !== b.x && a.y !== b.y) problems.push(`${e.id}: a piece is not horizontal or vertical`);
    if (a.x === b.x && a.y === b.y) problems.push(`${e.id}: a piece has no length`);
    segs.push({ edge: e.id, a, b, horizontal: a.y === b.y });
  }
  // a line must start on its first box and end on its last (not inside, not past it)
  for (const [n, p] of [[box(e.from), pts[0]], [box(e.to), pts[pts.length - 1]]] as const) {
    const onSide = (p.x >= n.x - 4 && p.x <= n.x + n.w + 4 && p.y >= n.y - 4 && p.y <= n.y + n.h + 4);
    if (!onSide) problems.push(`${e.id}: an end does not touch its box`);
  }
}

const lo = (s: Seg) => (s.horizontal ? Math.min(s.a.x, s.b.x) : Math.min(s.a.y, s.b.y));
const hi = (s: Seg) => (s.horizontal ? Math.max(s.a.x, s.b.x) : Math.max(s.a.y, s.b.y));
const at = (s: Seg) => (s.horizontal ? s.a.y : s.a.x);

// through a box (any box, the line's own ends included: a line may only touch its boxes from outside)
for (const s of segs) for (const n of NODES) {
  const x0 = s.horizontal ? lo(s) : at(s), x1 = s.horizontal ? hi(s) : at(s), y0 = s.horizontal ? at(s) : lo(s), y1 = s.horizontal ? at(s) : hi(s);
  if (x0 < n.x + W && x1 > n.x && y0 < n.y + H && y1 > n.y) problems.push(`${s.edge}: runs through the box ${n.id}`);
}
let crossings = 0;
for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
  const a = segs[i], b = segs[j];
  if (a.edge === b.edge) continue;
  if (a.horizontal === b.horizontal) {
    // parallel: on the same line and sharing a stretch is an overlap; closer than 10 px side by side reads as one line
    const apart = Math.abs(at(a) - at(b)), shared = Math.min(hi(a), hi(b)) - Math.max(lo(a), lo(b));
    if (apart < 1 && shared > 0) problems.push(`${a.edge} and ${b.edge}: share a stretch`);
    else if (apart < 10 && shared > 0) problems.push(`${a.edge} and ${b.edge}: run ${apart} px apart`);
  } else {
    const h = a.horizontal ? a : b, v = a.horizontal ? b : a;
    if (at(v) > lo(h) && at(v) < hi(h) && at(h) > lo(v) && at(h) < hi(v)) { crossings++; console.log(`crossing: ${h.edge} x ${v.edge}`); }
  }
}
console.log(`${NODES.length} boxes, ${EDGES.length} lines, ${segs.length} pieces, ${crossings} crossings`);
if (problems.length) { console.log(problems.join('\n')); process.exit(1); }
console.log('ok: only right angles, nothing overlaps, no line through a box');

// labels: each sits on the longest piece of its line. None may cover a box or another label.
// Width is estimated (the canvas measures the real font); measured links get " · 2,7 tis.× dnes" appended.
import { longest } from '../src/ui/infraRoute.ts';
const labels = EDGES.map((e) => {
  const pts = routePoints(box(e.from), box(e.to), e), g = longest(pts), f = e.at ?? 0.5;
  const flat = g.a.y === g.b.y, room = Math.abs(g.b.x - g.a.x) + Math.abs(g.b.y - g.a.y);
  let w = (e.label.length + (e.link ? 17 : 0)) * 5.7 + 10;
  if (flat) w = Math.min(w, Math.max(30, room - 26) + 10); // the canvas clips a label to its horizontal piece
  const mx = g.a.x + (g.b.x - g.a.x) * f, my = g.a.y + (g.b.y - g.a.y) * f;
  return { edge: e.id, x0: mx - w / 2, x1: mx + w / 2, y0: my - 8, y1: my + 8, clipped: flat && (e.label.length * 5.7 + 10) > Math.max(30, room - 26) + 10 };
});
const bad: string[] = [];
for (const l of labels) {
  if (l.clipped) bad.push(`${l.edge}: its label does not fit on its piece (it would be cut)`);
  for (const n of NODES) if (l.x0 < n.x + W && l.x1 > n.x && l.y0 < n.y + H && l.y1 > n.y) bad.push(`${l.edge}: its label covers the box ${n.id}`);
}
for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
  const a = labels[i], b = labels[j];
  if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) bad.push(`labels of ${a.edge} and ${b.edge} overlap`);
}
if (bad.length) { console.log(bad.join('\n')); process.exit(1); }
console.log('ok: no label covers a box or another label');
