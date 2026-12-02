// Dragging things out of the left panel: a transition, a loop, an effect, a filter, an element, a text or a file.
// Whoever can take one registers a ZONE (the timeline, the stack of the selected item on the right). While the
// pointer moves, each zone is asked whether it would take the thing there (and shows where it would land); on
// release the one that said yes gets it. A press without a move is a plain click.
import type React from 'react';
import type { FxKind, ItemType, Props } from '../doc';
import type { Asset } from './Editor';

export type Drag =
  | { kind: 'fx'; fx: FxKind; t: string; label: string }
  | { kind: 'filter'; id: string; label: string }
  /** len = null: it runs to the end of the clip */
  | { kind: 'new'; type: ItemType; p: Props; len: number | null; label: string }
  | { kind: 'asset'; asset: Asset; label: string };

export interface Zone {
  /** would it land here? (also the moment to show where) */
  over: (x: number, y: number, d: Drag) => boolean;
  drop: (x: number, y: number, d: Drag) => void;
  leave: () => void;
}

const zones = new Set<Zone>();
export const addZone = (z: Zone) => { zones.add(z); return () => { zones.delete(z); }; };

/** Put on onPointerDown of a card. `click` runs when the pointer was let go without dragging. */
export function dragStart(e: React.PointerEvent, d: Drag, click?: () => void) {
  if (e.button !== 0) return;
  e.preventDefault();
  const x0 = e.clientX, y0 = e.clientY;
  let ghost: HTMLDivElement | null = null;
  let active: Zone | null = null;
  const move = (ev: PointerEvent) => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      ghost = document.createElement('div');
      ghost.className = `drag-ghost ${d.kind === 'fx' ? d.fx : d.kind}`;
      ghost.textContent = d.label;
      document.body.appendChild(ghost);
      document.body.classList.add('dragging');
    }
    ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 10}px)`;
    let next: Zone | null = null;
    for (const z of zones) if (z.over(ev.clientX, ev.clientY, d)) { next = z; break; }
    if (active && active !== next) active.leave();
    active = next;
    ghost.classList.toggle('ok', !!next);
  };
  const end = (ev: PointerEvent) => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
    document.body.classList.remove('dragging');
    if (!ghost) { if (ev.type === 'pointerup') click?.(); return; }
    ghost.remove();
    if (active && ev.type === 'pointerup') active.drop(ev.clientX, ev.clientY, d);
    for (const z of zones) z.leave();
  };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
}
