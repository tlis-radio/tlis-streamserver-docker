// How a line of the map runs between two boxes: only horizontal and vertical pieces, leaving and entering a box
// through the middle of a side (or a set distance from it, so two lines on one side do not share a path).
//
//   h    straight across            v    straight down / up
//   hv   across, then down / up     vh   down / up, then across
//   hvh  across to a lane (a fixed x), along it, across again
//   vhv  down / up to a lane (a fixed y), along it, down / up again
//
// The layout in infra.ts is drawn so that no two lines share a stretch and no line runs through a box; the routes are
// spelled out there, nothing is searched for. A box dragged out of its row or column keeps right angles: a straight
// line then gets a bend in the middle.

export type P = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
export type Route = 'h' | 'v' | 'hv' | 'vh' | 'hvh' | 'vhv';
export interface RouteSpec {
  route?: Route;
  /** where it leaves the first box: distance from the middle of that side */
  a?: number;
  /** where it enters the second box: distance from the middle of that side */
  b?: number;
  /** where along its longest piece the label sits, 0..1 (default: the middle) */
  at?: number;
  /** hvh: the x of the vertical piece; vhv: the y of the horizontal piece */
  lane?: number;
}

/** how far from a box a line starts and ends */
export const GAP = 4;

export function routePoints(A: Box, B: Box, spec: RouteSpec = {}): P[] {
  const acx = A.x + A.w / 2, acy = A.y + A.h / 2, bcx = B.x + B.w / 2, bcy = B.y + B.h / 2;
  const a = spec.a ?? 0, b = spec.b ?? 0;
  /** the x where a horizontal piece meets the box, on the side facing `toward` */
  const sideX = (box: Box, cx: number, toward: number) => (toward >= cx ? box.x + box.w + GAP : box.x - GAP);
  const sideY = (box: Box, cy: number, toward: number) => (toward >= cy ? box.y + box.h + GAP : box.y - GAP);
  let route = spec.route ?? (Math.abs(acy - bcy) < 1 ? 'h' : Math.abs(acx - bcx) < 1 ? 'v' : 'hv');
  let lane = spec.lane;
  // a straight line whose ends no longer face each other (a box was dragged away) gets a bend half way
  if (route === 'h' && Math.abs(acy + a - (bcy + b)) > 1) { route = 'hvh'; lane = (acx + bcx) / 2; }
  if (route === 'v' && Math.abs(acx + a - (bcx + b)) > 1) { route = 'vhv'; lane = (acy + bcy) / 2; }

  switch (route) {
    case 'h': { const y = acy + a; return [{ x: sideX(A, acx, bcx), y }, { x: sideX(B, bcx, acx), y }]; }
    case 'v': { const x = acx + a; return [{ x, y: sideY(A, acy, bcy) }, { x, y: sideY(B, bcy, acy) }]; }
    case 'hv': { const y = acy + a, x = bcx + b; return [{ x: sideX(A, acx, x), y }, { x, y }, { x, y: sideY(B, bcy, y) }]; }
    case 'vh': { const x = acx + a, y = bcy + b; return [{ x, y: sideY(A, acy, y) }, { x, y }, { x: sideX(B, bcx, x), y }]; }
    case 'hvh': {
      const l = lane ?? (acx + bcx) / 2, y1 = acy + a, y2 = bcy + b;
      return [{ x: sideX(A, acx, l), y: y1 }, { x: l, y: y1 }, { x: l, y: y2 }, { x: sideX(B, bcx, l), y: y2 }];
    }
    default: {
      const l = lane ?? (acy + bcy) / 2, x1 = acx + a, x2 = bcx + b;
      return [{ x: x1, y: sideY(A, acy, l) }, { x: x1, y: l }, { x: x2, y: l }, { x: x2, y: sideY(B, bcy, l) }];
    }
  }
}

/** Total length and the point a given distance along the line. */
export const lengthOf = (pts: P[]) => pts.slice(1).reduce((s, p, i) => s + Math.abs(p.x - pts[i].x) + Math.abs(p.y - pts[i].y), 0);
export function pointAt(pts: P[], dist: number): P {
  let left = dist;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (left <= len || i === pts.length - 1) { const f = len ? Math.min(1, left / len) : 0; return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }; }
    left -= len;
  }
  return pts[pts.length - 1];
}
/** The longest piece: where the label sits. */
export function longest(pts: P[]): { a: P; b: P } {
  let best = { a: pts[0], b: pts[1] ?? pts[0] }, max = -1;
  for (let i = 1; i < pts.length; i++) {
    const len = Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
    if (len > max) { max = len; best = { a: pts[i - 1], b: pts[i] }; }
  }
  return best;
}
