// The timeline. One row per track (the top row is drawn on top), and the episode's audio as a waveform at the bottom.
// On the left of every row is the track's name (the pencil renames it) and a switch to hide it. A track holds any
// number of items one after another; the captions track holds one block per caption.
//
// An item is dragged to move it and pulled by its ends to change its length; on its track it stops at its
// neighbours, so two never overlap. Dragged up or down it goes to ANOTHER track (where there is room for it), and
// dragged above the top row it gets a new track of its own. With the magnet on, ends catch on the playhead, other
// items, captions, markers and beats. Ctrl/Shift + click picks more items; dragging one of them moves them all.
// The dots in the top corners of a block are its fade in / out (any way in or out: the length of it); diamonds at
// its bottom are its keyframes. Click or drag the ruler or the waveform to move the playhead; markers sit on the
// ruler (right click removes one); I / O mark a part of the clip (the export can take only that part).
// Double-click empty space in the captions row for a new caption. Ctrl + wheel zooms. The scrollbar is the editor's own.
// Things dragged out of the left panel (drag.ts) land here: a transition, loop, effect or filter on the item under
// the pointer; an element, text, file or effect on the free part of a layer under it (a ghost shows where); and
// on the line between two layers, above the top one or under the bottom one, on a NEW layer made right there.
// The thin strips along the bottom of a block are its stack: ways in (green), out (orange), loops and effects.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faEye, faEyeSlash, faLayerGroup, faPen, faPlus, faSliders, faVolumeHigh } from '@fortawesome/free-solid-svg-icons';
import { AUDIO0, ITEM_LABEL, MIN_MS, durationMs, findItem, fxOf, isFree, mapItem, mapTrack, newTrack, resized, sorted, withEdge, type ClipDoc, type Fx, type Item, type Track } from '../doc';
import { ANIMS, EFFECTS } from '../fx';
import { ON_DARK, speakerColor } from '../remotion/parts';
import { clock } from './api';
import { addZone, type Drag } from './drag';
import { ITEM_ICON } from './fields';
import { HScroll } from './ui';

/** 'audio' = the episode's audio (the bottom row); its id is always 'episode' */
export type Sel = { kind: 'caption' | 'item' | 'track' | 'audio'; id: string } | null;
export type Range = { a: number; b: number } | null;

interface Props {
  doc: ClipDoc; ms: number; playing: boolean; pps: number; sel: Sel; peaks: number[] | null;
  /** items picked together (Ctrl/Shift + click); the selected one is among them */
  multi: string[];
  onMulti: (ids: string[]) => void;
  beats: number[] | null;
  range: Range;
  /** ends catch on things nearby */
  magnet: boolean;
  /** items and captions that someone else (an agent) just changed: they flash once */
  changed?: string[];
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
  /** a transition, loop, effect or filter was dropped on an item */
  onDropFx: (d: Drag, itemId: string) => void;
  /** something new was dropped on a layer, or between layers */
  onDropNew: (d: Drag, w: Where) => void;
}

/** Where a dropped thing lands: on `track`, or on a new track put at `index` of doc.tracks. `room` = ms free from `start`. */
export interface Where { track?: string; index?: number; start: number; end: number; room: number }
type DropAt = { item: string } | (Where & { lineY?: number });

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

const numP = (i: Item, k: string) => (typeof i.p[k] === 'number' ? (i.p[k] as number) : 0);

function Bar({ start, end, pps, on, picked, color, label, cls, onDown, fade, keys, badge, fx, drop, flash }: {
  /** the item's stack, drawn as strips; drop = something dragged is about to land on it; flash = just changed by someone else */
  fx?: Fx[]; drop?: boolean; flash?: boolean;
  start: number; end: number; pps: number; on: boolean; picked?: boolean; color?: string; label: string; cls: string; onDown: (mode: Mode, e: React.PointerEvent) => void;
  /** fade in / out in ms, and what dragging their dots does */
  fade?: { in: number; out: number; onDown: (side: 'in' | 'out', e: React.PointerEvent) => void };
  /** keyframe times in ms from the start, and a click on one */
  keys?: { at: number[]; onPick: (t: number) => void };
  badge?: string;
}) {
  const w = Math.max(8, ((end - start) / 1000) * pps);
  const fi = fade ? Math.min(w, (fade.in / 1000) * pps) : 0, fo = fade ? Math.min(w, (fade.out / 1000) * pps) : 0;
  return (
    <div className={`bar-item ${cls}${on ? ' on' : ''}${picked ? ' picked' : ''}${drop ? ' drop' : ''}${flash ? ' changed' : ''}`} style={{ left: (start / 1000) * pps, width: w, ['--c' as string]: color ?? '#fff' }} onPointerDown={(e) => onDown('move', e)} title={label}>
      <div className="grip l" onPointerDown={(e) => onDown('left', e)} />
      {fi > 0 && <i className="fade-shade in" style={{ width: fi }} />}
      {fo > 0 && <i className="fade-shade out" style={{ width: fo }} />}
      <span>{badge && <b className="bar-badge">{badge}</b>}{label}</span>
      {fx?.map((f) => {
        if (f.off) return null;
        const timed = f.kind === 'in' || f.kind === 'out', len = end - start, ms = Math.min(f.ms ?? 0, len);
        const from = !timed ? 0 : f.kind === 'in' ? (f.delay ?? 0) : len - (f.delay ?? 0) - ms;
        return <i key={f.id} className={`fx-strip ${f.kind}`} style={{ left: (from / 1000) * pps, width: Math.max(3, ((timed ? ms : len) / 1000) * pps) }} />;
      })}
      {keys?.at.map((t) => <i key={t} className="kf" style={{ left: (t / 1000) * pps }} title="Kľúčový snímok" onPointerDown={(e) => { e.stopPropagation(); keys.onPick(t); }} />)}
      {fade && <i className="fade-dot in" style={{ left: fi }} title="Potiahni: príchod (prelínanie)" onPointerDown={(e) => fade.onDown('in', e)} />}
      {fade && <i className="fade-dot out" style={{ left: w - fo }} title="Potiahni: odchod (prelínanie)" onPointerDown={(e) => fade.onDown('out', e)} />}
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
  : i.type === 'image' || i.type === 'video' || i.type === 'audio' ? String(i.p.name ?? '') || ITEM_LABEL[i.type]
    : i.type === 'effect' ? EFFECTS.find((e) => e.id === i.p.style)?.label ?? ITEM_LABEL.effect : ITEM_LABEL[i.type]);
export const trackIcon = (t: Track) => (t.kind === 'captions' ? ITEM_ICON.captions : t.items.length && t.items.every((i) => i.type === t.items[0].type) ? ITEM_ICON[t.items[0].type] : faLayerGroup);

/** what a block shows before its name: speed, backwards, a curve */
const badgeOf = (i: Item) => {
  if (i.type !== 'video' && i.type !== 'audio') return '';
  const sp = numP(i, 'speed') || 1;
  return [i.p.curve ? '⤳' : '', i.p.reverse ? '◀' : '', sp !== 1 ? `${+sp.toFixed(2)}×` : ''].filter(Boolean).join(' ');
};

export function Timeline({ doc, ms, playing, pps, sel, peaks, multi, onMulti, beats, range, magnet, changed, onSel, onSeek, onMark, onLive, onCommit, onAddCaption, onZoom, onPickSource, onDropFx, onDropNew }: Props) {
  const dur = durationMs(doc);
  const width = (dur / 1000) * pps;
  const scroller = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const caps = useMemo(() => sorted(doc.captions), [doc.captions]);
  const rows = useMemo(() => [...doc.tracks].reverse(), [doc.tracks]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null); // the track an item is being dragged onto
  const [snapAt, setSnapAt] = useState<number | null>(null); // where an end caught, for the line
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
  const now = useRef({ doc, pps, ms, multi, magnet, beats });
  now.current = { doc, pps, ms, multi, magnet, beats };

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

  /** Everything an end can catch on, except the things being dragged. */
  const snapPoints = (except: Set<string>) => {
    const { doc: d, ms: playhead, beats: b } = now.current;
    const out = [0, durationMs(d), playhead];
    for (const t of d.tracks) for (const i of t.items) if (!except.has(i.id)) out.push(i.start, i.end);
    for (const c of d.captions) if (!except.has(c.id)) out.push(c.start, c.end);
    for (const m of d.markers ?? []) out.push(m.ms);
    for (const x of b ?? []) out.push(x);
    return out;
  };
  /** The nearest point to `v` within reach, or null. */
  const near = (pts: number[], v: number) => {
    const reach = (8 / now.current.pps) * 1000;
    let best: number | null = null;
    for (const p of pts) if (Math.abs(p - v) <= reach && (best == null || Math.abs(p - v) < Math.abs(best - v))) best = p;
    return best;
  };

  /** Dragging a caption or an item. The listeners sit on the window, so the drag goes on while the item changes rows. */
  const begin = (what: 'caption' | 'item', id: string) => (mode: Mode, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const add = e.ctrlKey || e.metaKey || e.shiftKey;
    if (what === 'item' && add) {
      // Ctrl/Shift + click: one more (or one less) in the group; nothing is dragged
      const cur = now.current.multi.length ? now.current.multi : sel?.kind === 'item' ? [sel.id] : [];
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      onMulti(next);
      onSel(next.length ? { kind: 'item', id: next[next.length - 1] } : null);
      return;
    }
    const group = what === 'item' && mode === 'move' && now.current.multi.length > 1 && now.current.multi.includes(id) ? now.current.multi : null;
    if (!group && what === 'item') onMulti([]);
    onSel({ kind: what, id });
    const d0 = now.current.doc;
    const src = what === 'caption' ? d0.captions.find((c) => c.id === id) : findItem(d0, id)?.item;
    if (!src) return;
    const st = { x: e.clientX, y: e.clientY, start: src.start, end: src.end, moved: false };
    const pts = snapPoints(new Set(group ?? [id]));
    // the group: where each one is, and how far all of them may go before one hits a neighbour
    const g0 = group ? group.map((gid) => findItem(d0, gid)).filter((x): x is NonNullable<typeof x> => !!x).map((h) => ({ id: h.item.id, start: h.item.start, end: h.item.end, track: h.track })) : [];
    let gLo = -Infinity, gHi = Infinity;
    for (const it of g0) {
      const others = it.track.items.filter((o) => !group!.includes(o.id));
      gLo = Math.max(gLo, Math.max(0, ...others.filter((o) => o.end <= it.start + 1).map((o) => o.end)) - it.start);
      gHi = Math.min(gHi, Math.min(durationMs(d0), ...others.filter((o) => o.start >= it.end - 1).map((o) => o.start)) - it.end);
    }
    const move = (ev: PointerEvent) => {
      if (!st.moved) { if (Math.abs(ev.clientX - st.x) < 3 && Math.abs(ev.clientY - st.y) < 8) return; st.moved = true; onMark(); }
      const { doc: d, pps: scale, magnet: mg } = now.current;
      const total = durationMs(d);
      let dx = ((ev.clientX - st.x) / scale) * 1000;
      const len = st.end - st.start;
      // the magnet: whichever end is nearer to something catches on it
      let caught: number | null = null;
      if (mg && !ev.altKey) {
        const a = mode !== 'right' ? near(pts, st.start + dx) : null, b = mode !== 'left' ? near(pts, st.end + dx) : null;
        const da = a == null ? Infinity : Math.abs(a - (st.start + dx)), db = b == null ? Infinity : Math.abs(b - (st.end + dx));
        if (da <= db && a != null) { dx = a - st.start; caught = a; } else if (b != null) { dx = b - st.end; caught = b; }
      }
      setSnapAt(caught);

      if (group) {
        const k = Math.min(Math.max(dx, gLo), gHi);
        return onLive((x) => g0.reduce((acc, it) => mapItem(acc, it.id, (i) => ({ ...i, start: Math.round(it.start + k), end: Math.round(it.end + k) })), x));
      }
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
      // a left end pulled on a video or a sound also moves where in its file it starts, so the picture stays put
      onLive((x) => mapItem(x, id, (i) => {
        const media = (i.type === 'video' || i.type === 'audio') && mode === 'left' && !i.p.curve && !i.p.reverse;
        const from = numP(i, 'from') + ((Math.round(s) - i.start) / 1000) * (numP(i, 'speed') || 1);
        return { ...i, start: Math.round(s), end: Math.round(en), p: media ? { ...i.p, from: Math.max(0, Math.round(from * 1000) / 1000) } : i.p };
      }));
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      setOver(null); setSnapAt(null);
      if (st.moved && what === 'item') onLive(pruned);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };

  /** Dragging the dot of a fade: the length of the way in / out (a fade when it had none). */
  const fadeDrag = (id: string | 'episode') => (side: 'in' | 'out', e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const d0 = now.current.doc;
    const it = id === 'episode' ? null : findItem(d0, id)?.item;
    if (id !== 'episode') { if (!it) return; onSel({ kind: 'item', id }); }
    const a0 = d0.audio ?? AUDIO0;
    const len = it ? it.end - it.start : durationMs(d0);
    const v0 = it ? numP(it, side === 'in' ? 'inMs' : 'outMs') : a0[side];
    const other = it ? numP(it, side === 'in' ? 'outMs' : 'inMs') : a0[side === 'in' ? 'out' : 'in'];
    const x0 = e.clientX;
    let marked = false;
    const move = (ev: PointerEvent) => {
      if (!marked) { marked = true; onMark(); }
      const dx = ((ev.clientX - x0) / now.current.pps) * 1000 * (side === 'in' ? 1 : -1);
      const v = Math.round(Math.min(Math.max(0, v0 + dx), Math.max(0, len - other)));
      if (!it) return onLive((x) => ({ ...x, audio: { ...(x.audio ?? AUDIO0), [side]: v } }));
      onLive((x) => mapItem(x, id, (i) => withEdge(i, side, v)));
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };

  // ---- things dragged in from the left panel
  const root = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<DropAt | null>(null);
  const dropAt = useRef<DropAt | null>(null);
  /** Where the dragged thing would land with the pointer here, or null when it cannot. */
  const target = (x: number, y: number, d: Drag): DropAt | null => {
    const view = scroller.current?.getBoundingClientRect(), all = root.current?.getBoundingClientRect(), box = inner.current?.getBoundingClientRect();
    if (!view || !all || !box || x < view.left || x > view.right || y < all.top || y > all.bottom) return null;
    const t = at(x);
    const rows = Array.from(inner.current!.querySelectorAll<HTMLElement>('.tl-row[data-track]'))
      .map((el) => ({ r: el.getBoundingClientRect(), track: doc.tracks.find((k) => k.id === el.dataset.track) }))
      .filter((o): o is { r: DOMRect; track: Track } => !!o.track);
    const on = rows.find((o) => y >= o.r.top && y < o.r.bottom);
    if (d.kind === 'fx' || d.kind === 'filter') {
      const it = on?.track.kind === 'items' ? on.track.items.find((i) => t >= i.start && t < i.end) : undefined;
      const takes = it && (d.kind === 'filter' ? it.type !== 'audio' && it.type !== 'effect' : d.fx === 'effect' ? it.type !== 'audio' && it.type !== 'effect' : d.fx === 'loop' ? it.type !== 'audio' : true);
      // an effect can also be an item of its own: on the line between two layers it is that, not a part of the item there
      const both = d.kind === 'fx' && d.fx === 'effect';
      if (!both || !rows.some((o) => Math.abs(y - o.r.top) < 8)) {
        if (it && takes) return { item: it.id };
        if (!both || it) return null;
      }
    }
    const len = d.kind === 'asset' ? (d.asset.kind !== 'image' && d.asset.sec ? d.asset.sec * 1000 : 5000) : d.kind === 'new' ? d.len : 4000;
    const snap = (v: number) => Math.round((magnet ? near(snapPoints(new Set()), v) : null) ?? v);
    const fresh = (index: number, lineY: number): DropAt => {
      const start = len == null ? 0 : Math.max(0, Math.min(snap(t), dur - MIN_MS));
      return { index, start, end: len == null ? dur : Math.min(dur, start + len), room: dur - start, lineY: lineY - box.top };
    };
    if (!rows.length) return fresh(doc.tracks.length, box.top + 26);
    const EDGE = 8, idx = (o: { track: Track }) => doc.tracks.indexOf(o.track), last = rows[rows.length - 1];
    if (y < rows[0].r.top + EDGE) return fresh(idx(rows[0]) + 1, rows[0].r.top);
    if (y >= last.r.bottom) return fresh(idx(last), last.r.bottom);
    const edge = rows.find((o, k) => k > 0 && Math.abs(y - o.r.top) < EDGE);
    if (edge) return fresh(idx(edge) + 1, edge.r.top);
    if (!on || on.track.kind !== 'items' || on.track.items.some((i) => t >= i.start && t < i.end)) return null;
    const prev = Math.max(0, ...on.track.items.filter((i) => i.end <= t).map((i) => i.end)), next = Math.min(dur, ...on.track.items.filter((i) => i.start > t).map((i) => i.start));
    const start = Math.min(Math.max(snap(t), prev), next - MIN_MS);
    if (next - start < MIN_MS || start < prev) return null;
    return { track: on.track.id, start, end: len == null ? next : Math.min(next, start + len), room: next - start };
  };
  const zone = useRef({ target, onDropFx, onDropNew });
  zone.current = { target, onDropFx, onDropNew };
  useEffect(() => addZone({
    over: (x, y, d) => { const w = zone.current.target(x, y, d); dropAt.current = w; setDrop(w); return !!w; },
    drop: (_x, _y, d) => { const w = dropAt.current; if (!w) return; if ('item' in w) zone.current.onDropFx(d, w.item); else zone.current.onDropNew(d, w); },
    leave: () => { dropAt.current = null; setDrop(null); },
  }), []);
  const ghost = drop && !('item' in drop) ? drop : null;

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
  const audio = doc.audio ?? AUDIO0;

  return (
    <div className="tl" ref={root} style={{ ['--heads' as string]: `${headW}px` }}>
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
          <div className={`tl-head audio${sel?.kind === 'audio' ? ' on' : ''}`} onClick={() => onSel({ kind: 'audio', id: 'episode' })} title="Zvuk epizódy">
            <FontAwesomeIcon icon={faVolumeHigh} className="tl-icon" /><span>{doc.episode ? 'Zvuk epizódy' : 'Bez epizódy'}</span>
            <button type="button" title={doc.episode ? 'Zmeniť epizódu alebo úsek' : 'Pridať zvuk: vybrať epizódu a úsek'} onClick={(e) => { e.stopPropagation(); onPickSource(); }}><FontAwesomeIcon icon={doc.episode ? faSliders : faPlus} /></button>
          </div>
        </div>
        <div className="tl-resize" onPointerDown={resizeHeads} title="Potiahni: šírka stĺpca s názvami" />

        <div className="tl-scroll" ref={scroller}>
          <div className="tl-inner" ref={inner} style={{ width: width + PAD + 60 }}>
            <div className="ruler" {...seek}>
              {range && <i className="range-mark" style={{ left: PAD + (range.a / 1000) * pps, width: ((range.b - range.a) / 1000) * pps }} />}
              {ticks.map((s) => <div key={s} className="tick" style={{ left: PAD + s * pps }}><span>{clock(s * 1000)}</span></div>)}
              {beats?.map((b) => <i key={b} className="beat" style={{ left: PAD + (b / 1000) * pps }} />)}
              {(doc.markers ?? []).map((m) => (
                <i key={m.id} className="marker" style={{ left: PAD + (m.ms / 1000) * pps }} title={`Značka ${clock(m.ms, true)} (pravým tlačidlom zmazať)`}
                  onPointerDown={(e) => { if (e.button !== 0) return; e.stopPropagation(); onSeek(m.ms); }}
                  onContextMenu={(e) => { e.preventDefault(); onCommit((d) => ({ ...d, markers: (d.markers ?? []).filter((x) => x.id !== m.id) })); }} />
              ))}
            </div>
            {rows.map((t) => {
              const items = sorted(t.items);
              return (
                <div key={t.id} data-track={t.id} className={`tl-row ${t.kind}${t.hidden ? ' off' : ''}${over === t.id ? ' over' : ''}`}
                  onPointerDown={(e) => { if (e.target === e.currentTarget) { onSel({ kind: 'track', id: t.id }); onMulti([]); onSeek(at(e.clientX)); } }}
                  onDoubleClick={(e) => { if (t.kind === 'captions' && e.target === e.currentTarget) onAddCaption(at(e.clientX)); }}>
                  <div className="tl-lane" style={{ left: PAD, width }}>
                    {t.kind === 'captions' ? caps.map((c) => (
                      <Bar key={c.id} cls="cap" start={c.start} end={c.end} pps={pps} on={sel?.kind === 'caption' && sel.id === c.id} flash={changed?.includes(c.id)} color={speakerColor(doc, c.speaker, ON_DARK)} label={c.text} onDown={begin('caption', c.id)} />
                    )) : items.map((it, k) => {
                      const next = items[k + 1];
                      const cut = next && Math.abs(next.start - it.end) <= 1 && next.p.inT && !ANIMS.find((a) => a.id === next.p.inT)?.textOnly && numP(next, 'inMs') > 0;
                      const kt = it.kf ? [...new Set(Object.values(it.kf).flatMap((keys) => keys.map((x) => x[0])))] : [];
                      return (
                        <React.Fragment key={it.id}>
                          <Bar cls={`lay ${it.type}`} start={it.start} end={Math.min(it.end, dur)} pps={pps} on={sel?.kind === 'item' && sel.id === it.id} flash={changed?.includes(it.id)} picked={multi.includes(it.id)} label={itemLabel(it)} onDown={begin('item', it.id)}
                            fx={fxOf(it)} drop={!!drop && 'item' in drop && drop.item === it.id}
                            badge={badgeOf(it)} fade={{ in: numP(it, 'inMs'), out: numP(it, 'outMs'), onDown: fadeDrag(it.id) }}
                            keys={kt.length ? { at: kt, onPick: (x) => { onSel({ kind: 'item', id: it.id }); onSeek(it.start + x); } } : undefined} />
                          {cut && <i className="cut-mark" style={{ left: (it.end / 1000) * pps }} title="Prechod: ďalší prvok prichádza cez tento" />}
                        </React.Fragment>
                      );
                    })}
                    {ghost && ghost.track === t.id && <i className="bar-ghost" style={{ left: (ghost.start / 1000) * pps, width: Math.max(8, ((ghost.end - ghost.start) / 1000) * pps) }} />}
                  </div>
                </div>
              );
            })}
            {ghost && ghost.lineY != null && (
              <div className="drop-line" style={{ top: ghost.lineY }}>
                <i className="bar-ghost" style={{ left: PAD + (ghost.start / 1000) * pps, width: Math.max(8, ((ghost.end - ghost.start) / 1000) * pps) }} />
                <span>Nová vrstva</span>
              </div>
            )}
            <div className={`tl-row audio${sel?.kind === 'audio' ? ' on' : ''}`} {...(doc.episode ? seek : {})} onPointerDown={(e) => { onSel({ kind: 'audio', id: 'episode' }); if (doc.episode) seek.onPointerDown(e); }}>
              <div className="tl-lane" style={{ left: PAD, width }}>
                {!doc.episode ? <span className="track-note">Bez zvuku z epizódy</span>
                  : peaks ? <Wave peaks={peaks} width={width} height={40} /> : <span className="track-note">Načítavam zvuk…</span>}
              </div>
              {doc.episode && (
                <div className="audio-fades" style={{ left: PAD, width }}>
                  {audio.in > 0 && <i className="fade-shade in" style={{ width: (audio.in / 1000) * pps }} />}
                  {audio.out > 0 && <i className="fade-shade out" style={{ width: (audio.out / 1000) * pps }} />}
                  <i className="fade-dot in" style={{ left: (audio.in / 1000) * pps }} title="Potiahni: zvuk pomaly zosilnie" onPointerDown={(e) => fadeDrag('episode')('in', e)} />
                  <i className="fade-dot out" style={{ left: width - (audio.out / 1000) * pps }} title="Potiahni: zvuk pomaly zoslabne" onPointerDown={(e) => fadeDrag('episode')('out', e)} />
                </div>
              )}
            </div>
            {snapAt != null && <div className="snap-line" style={{ left: PAD + (snapAt / 1000) * pps }} />}
            <div className="playhead" style={{ left: PAD + (ms / 1000) * pps }} />
          </div>
        </div>
      </div>
      <div className="tl-foot"><div className="tl-foot-pad" /><HScroll target={scroller} dep={`${pps}:${dur}`} /></div>
    </div>
  );
}
