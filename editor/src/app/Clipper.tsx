// Which part of a sound or a video goes into the clip. Opens when one is put on the timeline (and from its settings
// later): the file plays here, the strip under it is the whole file with the chosen part on it. Drag the part to
// move it, its ends to change its length, click the strip to listen from there; "Detail" shows the part up close.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faPause, faPlay, faXmark } from '@fortawesome/free-solid-svg-icons';
import { clock } from './api';
import { Help, Num, Seg } from './ui';

export interface ClipSource { name: string; kind: 'video' | 'audio'; url: string; sec?: number }

/** Loudness of a short file for the strip (long ones would take too much memory to decode in the browser). */
async function peaksOf(url: string, n: number): Promise<number[] | null> {
  const buf = await (await fetch(url)).arrayBuffer();
  if (buf.byteLength > 60_000_000) return null;
  const ctx = new AudioContext();
  try {
    const a = await ctx.decodeAudioData(buf);
    const d = a.getChannelData(0), step = Math.max(1, Math.floor(d.length / n)), out: number[] = [];
    let top = 0.01;
    for (let i = 0; i < n; i++) { let m = 0; for (let j = i * step; j < (i + 1) * step && j < d.length; j += 16) m = Math.max(m, Math.abs(d[j])); out.push(m); top = Math.max(top, m); }
    return out.map((v) => v / top);
  } finally { ctx.close(); }
}

export function Clipper({ src, room, init, onCancel, onPick }: {
  src: ClipSource;
  /** the most the clip has room for, ms */
  room: number;
  /** what was chosen before (seconds in the file, ms long) */
  init?: { from: number; len: number };
  onCancel: () => void;
  onPick: (fromSec: number, lenMs: number) => void;
}) {
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [dur, setDur] = useState(src.sec ?? 0);
  const [from, setFrom] = useState(init?.from ?? 0);
  const [len, setLen] = useState((init?.len ?? Math.min(room, 15_000)) / 1000);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [view, setView] = useState<'all' | 'detail'>('all');
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [broken, setBroken] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  const stopAt = useRef<number | null>(null);
  const maxLen = Math.max(0.2, Math.min(room / 1000, dur || Infinity));

  useEffect(() => {
    if (src.kind !== 'audio' || (src.sec ?? 0) > 1200) return;
    let alive = true;
    peaksOf(src.url, 1200).then((p) => { if (alive) setPeaks(p); }, () => {});
    return () => { alive = false; };
  }, [src]);

  const el = () => media.current;
  useEffect(() => {
    const m = el();
    if (!m) return;
    const meta = () => { const d = Number.isFinite(m.duration) ? m.duration : src.sec ?? 0; setDur(d); if (!init) setLen((l) => Math.min(l, d, room / 1000)); m.currentTime = from; };
    const time = () => { setPos(m.currentTime); if (stopAt.current != null && m.currentTime >= stopAt.current) { m.pause(); stopAt.current = null; } };
    const play = () => setPlaying(true), pause = () => setPlaying(false);
    const fail = () => setBroken(true);
    m.addEventListener('loadedmetadata', meta); m.addEventListener('timeupdate', time); m.addEventListener('play', play); m.addEventListener('pause', pause); m.addEventListener('error', fail);
    return () => { m.removeEventListener('loadedmetadata', meta); m.removeEventListener('timeupdate', time); m.removeEventListener('play', play); m.removeEventListener('pause', pause); m.removeEventListener('error', fail); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // the position moves smoothly while playing (timeupdate comes only a few times a second)
  useEffect(() => {
    if (!playing) return;
    let r = 0;
    const tick = () => { const m = el(); if (m) { setPos(m.currentTime); if (stopAt.current != null && m.currentTime >= stopAt.current) { m.pause(); stopAt.current = null; } } r = requestAnimationFrame(tick); };
    r = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(r);
  }, [playing]);

  const seek = (t: number) => { const m = el(); if (m) m.currentTime = Math.max(0, Math.min(dur || t, t)); setPos(t); };
  const playPart = () => { const m = el(); if (!m) return; m.currentTime = from; stopAt.current = from + len; m.play().catch(() => {}); };
  const toggle = () => { const m = el(); if (!m) return; if (m.paused) { stopAt.current = null; m.play().catch(() => {}); } else m.pause(); };

  // the strip: the whole file, or the part with a little around it
  // while the length is not known yet the strip is as long as the chosen part, so both edges can be grabbed
  const win = useMemo(() => (view === 'all' || !dur ? { a: 0, b: dur || Math.max(1, from + len) } : { a: Math.max(0, from - Math.max(5, len * 0.5)), b: Math.min(dur, from + len + Math.max(5, len * 0.5)) }), [view, dur, from, len]);
  const toX = (t: number) => ((t - win.a) / (win.b - win.a)) * 100;
  const fromX = (clientX: number) => { const r = strip.current!.getBoundingClientRect(); return win.a + ((clientX - r.left) / r.width) * (win.b - win.a); };

  const drag = (mode: 'move' | 'a' | 'b') => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const t0 = fromX(e.clientX), f0 = from, l0 = len;
    const move = (ev: PointerEvent) => {
      const dt = fromX(ev.clientX) - t0;
      if (mode === 'move') { const f = Math.min(Math.max(0, f0 + dt), Math.max(0, dur - l0)); setFrom(f); seek(f); }
      else if (mode === 'a') { const f = Math.min(Math.max(0, f0 + dt, f0 + l0 - maxLen), f0 + l0 - 0.2); setFrom(f); setLen(f0 + l0 - f); seek(f); }
      else setLen(Math.min(Math.max(0.2, l0 + dt), maxLen, dur - f0));
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.code === 'Space') { e.preventDefault(); toggle(); }
      if (e.key === 'Escape') onCancel();
      if (e.key === 'Enter') onPick(from, Math.round(len * 1000));
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  });

  const ticks = useMemo(() => {
    const span = win.b - win.a, step = [1, 2, 5, 10, 30, 60, 120, 300, 600, 900, 1800].find((s) => span / s <= 10) ?? 3600;
    const out: number[] = [];
    for (let t = Math.ceil(win.a / step) * step; t <= win.b; t += step) out.push(t);
    return out;
  }, [win]);

  return (
    <div className="dialog-back" onMouseDown={onCancel}>
      <div className="dialog clipper" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-head"><b className="grow">{src.name}</b><Help>Potiahni vyznačený úsek alebo jeho okraje. Klik na pás = počúvať odtiaľ. Medzerník prehrá, Enter použije.</Help><button className="icon-btn" onClick={onCancel} title="Zavrieť"><FontAwesomeIcon icon={faXmark} /></button></div>
        {broken && <div className="clipper-broken">Súbor sa nedá prehrať. Je poškodený, nahraj ho znova.</div>}
        {src.kind === 'video'
          ? <video ref={media} src={src.url} className="clipper-video" preload="auto" playsInline onClick={toggle} />
          : <audio ref={media} src={src.url} preload="auto" />}
        <div className="clipper-bar">
          <button className="play" onClick={toggle} title="Prehrať / stop (medzerník)"><FontAwesomeIcon icon={playing ? faPause : faPlay} /></button>
          <span className="time">{clock(pos * 1000, true)} <span className="dim">/ {clock(dur * 1000)}</span></span>
          <span className="grow" />
          <Seg value={view} onChange={setView} options={[{ value: 'all', label: 'Celé' }, { value: 'detail', label: 'Detail' }]} />
        </div>
        <div className="clipper-strip" ref={strip} onPointerDown={(e) => { if (e.button === 0) seek(fromX(e.clientX)); }}>
          {peaks && <div className="clipper-wave">{peaks.map((v, i) => { const t = (i / peaks.length) * dur; return t >= win.a && t <= win.b ? <i key={i} style={{ left: `${toX(t)}%`, height: `${Math.max(4, v * 100)}%` }} /> : null; })}</div>}
          {ticks.map((t) => <span key={t} className="clipper-tick" style={{ left: `${toX(t)}%` }}>{clock(t * 1000)}</span>)}
          <div className="clipper-sel" style={{ left: `${toX(from)}%`, width: `${Math.max(0.3, toX(from + len) - toX(from))}%` }} onPointerDown={drag('move')}>
            <i className="grip l" onPointerDown={drag('a')} /><i className="grip r" onPointerDown={drag('b')} />
          </div>
          <div className="clipper-pos" style={{ left: `${toX(pos)}%` }} />
        </div>
        <div className="clipper-foot">
          <label>Začiatok<Num value={from} min={0} max={Math.max(0, dur - 0.2)} step={0.1} digits={1} unit="s" onChange={(v) => { setFrom(v); setLen((l) => Math.min(l, Math.max(0.2, dur - v))); seek(v); }} /></label>
          <label>Dĺžka<Num value={len} min={0.2} max={maxLen} step={0.1} digits={1} unit="s" onChange={setLen} /></label>
          <span className="grow" />
          <button className="btn" onClick={playPart}><FontAwesomeIcon icon={faPlay} />Prehrať úsek</button>
          <button className="btn" onClick={onCancel}>Zrušiť</button>
          <button className="btn-primary" onClick={() => onPick(from, Math.round(len * 1000))} disabled={!dur}>Použiť</button>
        </div>
      </div>
    </div>
  );
}
