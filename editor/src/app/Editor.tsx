// The editor of one project, laid out like a video editor:
//   top     project name, saving, export
//   left    what you can put in: templates, layers, captions, project (tabs with icons along the top)
//   middle  the player: the same component the renderer uses, optionally under an Instagram overlay
//   right   the settings of whatever is selected (a layer or a caption)
//   bottom  tools and the timeline: one row per layer
// Every change is saved to the curator a moment later; nothing here ever touches the transcript.
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowDown, faArrowLeft, faArrowRotateLeft, faArrowRotateRight, faArrowUp, faArrowUpRightFromSquare, faClosedCaptioning, faCopy, faCropSimple, faDownload, faEye, faEyeSlash,
  faFileExport, faFileImport, faFilm, faGear, faLayerGroup, faMagnifyingGlassMinus, faMagnifyingGlassPlus, faMobileScreen, faObjectGroup, faPause, faPlay, faPlus, faScissors,
  faSwatchbook, faTrash,
} from '@fortawesome/free-solid-svg-icons';
import {
  FPS, HEIGHT, LAYER_LABEL, LAYER_TYPES, MIN_CAPTION_MS, WIDTH, captionsFromCues, captionsFromSentences, durationFrames, durationMs, merged, migrate, moved, newLayer,
  parseSrt, resized, sorted, speakerOrder, split, spread, toSrt, tokenize, uid, withPreset, withText, type Caption, type ClipDoc, type Layer, type LayerType,
} from '../doc';
import { Clip } from '../remotion/Clip';
import { ON_DARK, speakerColor } from '../remotion/parts';
import { api, authFetch, clock, downloadRender, embedded, fileName, loadAudio, loadTranscript, saveBlob, type Me, type Project, type RenderJob } from './api';
import { TemplateCards } from './App';
import { LAYER_ICON, fieldsOf } from './fields';
import { InstaOverlay } from './Insta';
import { Timeline, type Sel } from './Timeline';
import { Chip, Color, Num, Select, Switch, confirmBox } from './ui';

// ---------- undo ----------

interface Hist { past: ClipDoc[]; doc: ClipDoc; future: ClipDoc[] }

function useDoc(initial: ClipDoc) {
  const [h, setH] = useState<Hist>({ past: [], doc: initial, future: [] });
  /** a change that is its own undo step */
  const commit = useCallback((fn: (d: ClipDoc) => ClipDoc) => setH((x) => { const doc = fn(x.doc); return doc === x.doc ? x : { past: [...x.past.slice(-100), x.doc], doc, future: [] }; }), []);
  /** a change inside a step that was opened with mark() (typing, dragging) */
  const live = useCallback((fn: (d: ClipDoc) => ClipDoc) => setH((x) => { const doc = fn(x.doc); return doc === x.doc ? x : { ...x, doc }; }), []);
  const mark = useCallback(() => setH((x) => (x.past[x.past.length - 1] === x.doc ? x : { past: [...x.past.slice(-100), x.doc], doc: x.doc, future: [] })), []);
  const undo = useCallback(() => setH((x) => {
    const past = [...x.past];
    let doc = past.pop();
    while (doc === x.doc) doc = past.pop();
    return doc ? { past, doc, future: [x.doc, ...x.future] } : x;
  }), []);
  const redo = useCallback(() => setH((x) => (x.future.length ? { past: [...x.past, x.doc], doc: x.future[0], future: x.future.slice(1) } : x)), []);
  return { doc: h.doc, commit, live, mark, undo, redo, canUndo: h.past.some((p) => p !== h.doc), canRedo: h.future.length > 0 };
}

/** Loudness of the clip in 20 ms steps, 0..1, for the waveform on the timeline. */
async function peaksOf(url: string): Promise<number[]> {
  const buf = await (await fetch(url)).arrayBuffer();
  const ctx = new AudioContext();
  try {
    const audio = await ctx.decodeAudioData(buf);
    const data = audio.getChannelData(0);
    const size = Math.max(1, Math.floor(audio.sampleRate / 50));
    const out: number[] = [];
    let top = 0.01;
    for (let i = 0; i < data.length; i += size) {
      let m = 0;
      for (let j = i; j < i + size && j < data.length; j += 8) m = Math.max(m, Math.abs(data[j]));
      out.push(m); top = Math.max(top, m);
    }
    return out.map((v) => v / top);
  } finally { ctx.close(); }
}

// ---------- the screen ----------

export function Editor({ id, me, onBack }: { id: number; me: Me; onBack: () => void }) {
  const [project, setProject] = useState<Project | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<Project>(`/api/clips/${id}`).then((p) => setProject({ ...p, doc: migrate(p.doc) }), (e: Error) => setErr(e.message)); }, [id]);
  if (err) return <div className="center"><div className="notice"><b>Projekt sa nepodarilo otvoriť</b><span>{err}</span><button className="btn" onClick={onBack}>Späť na projekty</button></div></div>;
  if (!project) return <div className="center dim">Otváram projekt…</div>;
  return <Loaded project={project} me={me} onBack={onBack} />;
}

type Tab = 'templates' | 'layers' | 'captions' | 'project';
type SaveState = 'saved' | 'dirty' | 'saving' | 'error';
const TABS: { id: Tab; label: string; icon: typeof faFilm }[] = [
  { id: 'templates', label: 'Šablóny', icon: faSwatchbook }, { id: 'layers', label: 'Vrstvy', icon: faLayerGroup },
  { id: 'captions', label: 'Titulky', icon: faClosedCaptioning }, { id: 'project', label: 'Projekt', icon: faGear },
];

export function Loaded({ project, onBack }: { project: Project; me: Me; onBack: () => void }) {
  const { doc, commit, live, mark, undo, redo, canUndo, canRedo } = useDoc(project.doc);
  const [name, setName] = useState(project.name);
  const [sel, setSel] = useState<Sel>(null);
  const [tab, setTab] = useState<Tab>('captions');
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioErr, setAudioErr] = useState('');
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [pps, setPps] = useState(70);
  const [insta, setInsta] = useState(false);
  const [zone, setZone] = useState(false);
  const [note, setNote] = useState('');
  const player = useRef<PlayerRef>(null);

  const dur = durationMs(doc);
  const frames = durationFrames(doc);
  const ms = (frame / FPS) * 1000;
  const caps = useMemo(() => sorted(doc.captions), [doc.captions]);
  const selCap = sel?.kind === 'caption' ? caps.find((c) => c.id === sel.id) ?? null : null;
  const selLayer = sel?.kind === 'layer' ? doc.layers.find((l) => l.id === sel.id) ?? null : null;
  const current = caps.find((c) => ms >= c.start && ms < c.end) ?? null;

  // ---- audio: the part of the episode this clip is made of
  const { id: episodeId } = doc.episode;
  const { from, to } = doc.source;
  useEffect(() => {
    let alive = true;
    let url: string | null = null;
    setAudioUrl(null); setPeaks(null); setAudioErr('');
    loadAudio(episodeId, from, to, () => alive).then((u) => {
      if (!alive || !u) return;
      url = u; setAudioUrl(u);
      peaksOf(u).then((p) => { if (alive) setPeaks(p); }, () => {});
    }, (e: Error) => { if (alive) setAudioErr(e.message); });
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [episodeId, from, to]);

  // ---- player
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    const onFrame = (e: { detail: { frame: number } }) => setFrame(e.detail.frame);
    const onPlay = () => setPlaying(true), onPause = () => setPlaying(false);
    p.addEventListener('frameupdate', onFrame); p.addEventListener('seeked', onFrame);
    p.addEventListener('play', onPlay); p.addEventListener('pause', onPause); p.addEventListener('ended', onPause);
    return () => {
      p.removeEventListener('frameupdate', onFrame); p.removeEventListener('seeked', onFrame);
      p.removeEventListener('play', onPlay); p.removeEventListener('pause', onPause); p.removeEventListener('ended', onPause);
    };
  }, []);
  const seek = useCallback((t: number) => { const f = Math.min(frames - 1, Math.max(0, Math.round((t / 1000) * FPS))); player.current?.seekTo(f); setFrame(f); }, [frames]);
  const toggle = useCallback(() => { const p = player.current; if (!p) return; if (p.isPlaying()) p.pause(); else { if (p.getCurrentFrame() >= frames - 1) p.seekTo(0); p.play(); } }, [frames]);
  const inputProps = useMemo(() => ({ doc, audioUrl }), [doc, audioUrl]);

  // ---- the preview's size, for the overlay drawn in video pixels
  const stage = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.3);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / WIDTH));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---- saving
  const [save, setSave] = useState<SaveState>(project.doc === migrate(project.doc) ? 'saved' : 'dirty');
  const saved = useRef({ doc: project.doc, name: project.name });
  const latest = useRef({ doc, name });
  latest.current = { doc, name };
  const flush = useCallback(async () => {
    const now = latest.current;
    if (now.doc === saved.current.doc && now.name === saved.current.name) return;
    setSave('saving');
    try {
      await api(`/api/clips/${project.id}`, { method: 'PUT', json: { name: now.name.trim() || 'Klip', doc: now.doc } });
      saved.current = now;
      setSave(latest.current.doc === now.doc && latest.current.name === now.name ? 'saved' : 'dirty');
    } catch { setSave('error'); }
  }, [project.id]);
  useEffect(() => {
    if (doc === saved.current.doc && name === saved.current.name) return;
    setSave('dirty');
    const t = setTimeout(flush, 1000);
    return () => clearTimeout(t);
  }, [doc, name, flush]);
  const back = async () => { await flush(); onBack(); };

  const say = (text: string) => { setNote(text); setTimeout(() => setNote((n) => (n === text ? '' : n)), 3500); };

  // ---- captions
  const patch = useCallback((cid: string, fn: (c: Caption) => Caption, how: 'commit' | 'live' = 'commit') =>
    (how === 'commit' ? commit : live)((d) => ({ ...d, captions: d.captions.map((c) => (c.id === cid ? fn(c) : c)) })), [commit, live]);
  const splitAt = () => {
    const c = selCap && ms > selCap.start && ms < selCap.end ? selCap : current;
    if (!c) return say('Postav prehrávaciu hlavu do titulku, ktorý chceš rozdeliť.');
    const two = split(c, ms);
    if (!two) return say('Titulok s jedným slovom sa rozdeliť nedá.');
    commit((d) => ({ ...d, captions: d.captions.flatMap((x) => (x.id === c.id ? two : [x])) }));
    setSel({ kind: 'caption', id: two[1].id });
  };
  const mergeNext = () => {
    if (!selCap) return;
    const next = caps[caps.indexOf(selCap) + 1];
    if (!next) return;
    commit((d) => ({ ...d, captions: d.captions.flatMap((x) => (x.id === selCap.id ? [merged(selCap, next)] : x.id === next.id ? [] : [x])) }));
  };
  const addCaption = useCallback((t: number) => {
    commit((d) => {
      const list = sorted(d.captions);
      if (list.some((c) => t >= c.start && t < c.end)) return d;
      const next = list.find((c) => c.start > t);
      const end = Math.min(t + 1500, next ? next.start : durationMs(d));
      if (end - t < MIN_CAPTION_MS) return d;
      const prev = [...list].reverse().find((c) => c.end <= t);
      const c: Caption = { id: uid(), start: Math.round(t), end: Math.round(end), text: 'Nový titulok', speaker: prev?.speaker ?? null, words: spread(['Nový', 'titulok'], t, end) };
      setTimeout(() => setSel({ kind: 'caption', id: c.id }));
      return { ...d, captions: [...d.captions, c] };
    });
  }, [commit]);

  // ---- layers
  const setLayer = useCallback((lid: string, fn: (l: Layer) => Layer, how: 'commit' | 'live' = 'commit') =>
    (how === 'commit' ? commit : live)((d) => ({ ...d, layers: d.layers.map((l) => (l.id === lid ? fn(l) : l)) })), [commit, live]);
  const addLayer = (type: LayerType) => {
    if (type === 'captions' && doc.layers.some((l) => l.type === 'captions')) return say('Vrstva titulkov už v projekte je.');
    const l = newLayer(type, dur);
    if (type === 'text') { l.start = Math.round(ms); l.end = Math.min(dur, Math.round(ms) + 4000); }
    // a background belongs under everything, the rest goes on top
    commit((d) => ({ ...d, layers: type === 'background' ? [l, ...d.layers] : [...d.layers, l] }));
    setSel({ kind: 'layer', id: l.id });
  };
  const shift = (lid: string, by: number) => commit((d) => {
    const i = d.layers.findIndex((l) => l.id === lid), j = i + by;
    if (i < 0 || j < 0 || j >= d.layers.length) return d;
    const layers = [...d.layers];
    [layers[i], layers[j]] = [layers[j], layers[i]];
    return { ...d, layers };
  });

  const remove = useCallback(() => {
    if (!sel) return;
    if (sel.kind === 'caption') commit((d) => ({ ...d, captions: d.captions.filter((x) => x.id !== sel.id) }));
    else commit((d) => ({ ...d, layers: d.layers.filter((x) => x.id !== sel.id) }));
    setSel(null);
  }, [sel, commit]);

  const applyTemplate = async (id: string) => {
    if (!await confirmBox({ title: 'Použiť šablónu?', text: 'Vrstvy projektu sa nahradia vrstvami šablóny. Titulky, mená hlasov a popis ostanú. Dá sa to vrátiť cez Späť.', ok: 'Použiť' })) return;
    commit((d) => withPreset(d, id));
    setSel(null);
  };

  // ---- keys
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { if (typing) return; e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { if (typing) return; e.preventDefault(); redo(); return; }
      if (typing || document.querySelector('.dialog-back')) return;
      if (e.code === 'Space') { e.preventDefault(); toggle(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') remove();
      else if (e.key === 'ArrowLeft') seek(((player.current?.getCurrentFrame() ?? 0) - (e.shiftKey ? FPS : 1)) / FPS * 1000);
      else if (e.key === 'ArrowRight') seek(((player.current?.getCurrentFrame() ?? 0) + (e.shiftKey ? FPS : 1)) / FPS * 1000);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [toggle, remove, seek, undo, redo]);

  // ---- SRT in and out, captions again from the transcript
  const file = useRef<HTMLInputElement>(null);
  const importSrt = async (f: File) => {
    const cues = parseSrt(await f.text());
    const { captions, inEpisodeTime } = captionsFromCues(cues, doc);
    if (!captions.length) return say(cues.length ? 'V súbore nie sú titulky, ktoré by patrili do tohto úseku.' : 'V súbore sa nenašli žiadne titulky (čakám .srt).');
    if (!await confirmBox({ title: `Nahradiť titulky (${doc.captions.length}) titulkami zo súboru (${captions.length})?`, text: inEpisodeTime ? 'Časy v súbore sú v čase celej epizódy: posunú sa na začiatok klipu.' : undefined, ok: 'Nahradiť' })) return;
    commit((d) => ({ ...d, captions }));
    setSel(null);
  };
  const exportSrt = () => saveBlob(new Blob([toSrt(doc.captions)], { type: 'application/x-subrip;charset=utf-8' }), `${fileName(name)}.srt`);
  const fromTranscript = async () => {
    try {
      const t = await loadTranscript(doc.episode.id);
      const captions = captionsFromSentences(t.sentences, doc.source.from, doc.source.to);
      if (!captions.length) return say('Prepis v tomto úseku nemá žiadne slová.');
      if (!await confirmBox({ title: 'Vyrobiť titulky znova z prepisu?', text: `Tvojich ${doc.captions.length} titulkov sa nahradí. Dá sa to vrátiť cez Späť.`, ok: 'Vyrobiť' })) return;
      commit((d) => ({ ...d, captions, speakers: { ...t.speakerNames, ...d.speakers } }));
      setSel(null);
    } catch (e) { say((e as Error).message); }
  };

  // ---- render
  const [quality, setQuality] = useState<'1080' | '720'>('1080');
  const [job, setJob] = useState<RenderJob | null>(null);
  const startRender = async () => {
    try {
      await flush();
      setJob(await api<RenderJob>('/editor/api/render', { method: 'POST', json: { doc: latest.current.doc, name: fileName(name), quality } }));
    } catch (e) { say((e as Error).message); }
  };
  const jobId = job?.id, jobState = job?.state;
  useEffect(() => {
    if (!jobId || jobState === 'done' || jobState === 'error') return;
    const t = setInterval(async () => {
      const r = await authFetch(`/editor/api/render/${jobId}`);
      if (r.status === 404) return setJob((j) => (j ? { ...j, state: 'error', error: 'Render sa stratil (server sa reštartoval). Spusti ho znova.' } : j));
      if (!r.ok) return;
      const next = await r.json() as RenderJob;
      setJob(next);
      if (next.state === 'done') downloadRender(next).catch((e: Error) => say(e.message));
    }, 2000);
    return () => clearInterval(t);
  }, [jobId, jobState]);
  const busy = job?.state === 'queued' || job?.state === 'rendering';

  const [thumbFrame, setThumbFrame] = useState(0);
  const openTab = (t: Tab) => { if (t === 'templates') setThumbFrame(frame || Math.round(((caps[0]?.start ?? 0) / 1000) * FPS) + 12); setTab(t); };
  const speakers = speakerOrder(doc);
  const zoomBy = useCallback((k: number) => setPps((p) => Math.min(400, Math.max(10, p * k))), []);
  const top = [...doc.layers].reverse();

  return (
    <div className="editor">
      {/* ---------------- top */}
      <header className="top">
        <div className="top-side">
          <button className="icon-btn" onClick={back} title="Späť na projekty"><FontAwesomeIcon icon={faArrowLeft} /></button>
          <span className={`save ${save}`}>{save === 'saved' ? 'Uložené' : save === 'saving' ? 'Ukladám…' : save === 'error' ? 'Neuložené!' : 'Zmeny…'}</span>
          {save === 'error' && <button className="btn" onClick={flush}>Uložiť znova</button>}
          {note && <span className="note">{note}</span>}
        </div>
        <input className="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Názov klipu" spellCheck={false} />
        <div className="top-side end">
          {embedded && <a className="icon-btn" href={`/editor?project=${project.id}`} target="_blank" rel="noreferrer" title="Otvoriť na celú obrazovku"><FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>}
          {job?.state === 'done' && <button className="btn" onClick={() => downloadRender(job).catch((e: Error) => say(e.message))}><FontAwesomeIcon icon={faDownload} />Stiahnuť znova</button>}
          {busy ? (
            <span className="render"><span className="render-bar"><i style={{ width: `${Math.round((job?.progress ?? 0) * 100)}%` }} /></span>{job?.state === 'queued' ? `Čaká v rade (${job.waiting})` : `Renderujem ${Math.round((job?.progress ?? 0) * 100)} %`}</span>
          ) : (
            <>
              <Select value={quality} onChange={setQuality} title="Rozlíšenie videa" options={[{ value: '1080', label: '1080 × 1920' }, { value: '720', label: '720 × 1280 (rýchlejšie)' }]} />
              <button className="btn-primary" onClick={startRender} disabled={!audioUrl}><FontAwesomeIcon icon={faFilm} />Exportovať MP4</button>
            </>
          )}
        </div>
      </header>
      {job?.state === 'error' && <div className="error">Render zlyhal: {job.error}</div>}
      {audioErr && <div className="error">Zvuk sa nepodarilo načítať: {audioErr}</div>}

      <div className="work">
        {/* ---------------- left: what goes in */}
        <section className="panel left">
          <div className="tabs">
            {TABS.map((t) => <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => openTab(t.id)}><FontAwesomeIcon icon={t.icon} /><span>{t.label}</span></button>)}
          </div>

          {tab === 'templates' && (
            <div className="scroll pad">
              <div className="hint">Šablóna je hotová sada vrstiev. Po použití sa dá každá vrstva zmeniť, zmazať alebo doplniť ďalšou.</div>
              <TemplateCards value={doc.template} doc={doc} frame={thumbFrame} onChange={applyTemplate} />
            </div>
          )}

          {tab === 'layers' && (
            <div className="scroll">
              <div className="pad">
                <div className="section-title">Pridať vrstvu</div>
                <div className="add-grid">
                  {LAYER_TYPES.map((t) => <button key={t} onClick={() => addLayer(t)}><FontAwesomeIcon icon={LAYER_ICON[t]} /><span>{LAYER_LABEL[t]}</span></button>)}
                </div>
                <div className="section-title">Vrstvy projektu <span className="dim">(horná je navrchu)</span></div>
              </div>
              {!top.length && <div className="dim pad">Projekt nemá žiadnu vrstvu.</div>}
              {top.map((l, i) => (
                <div key={l.id} className={`layer-row${selLayer?.id === l.id ? ' on' : ''}${l.hidden ? ' off' : ''}`} onClick={() => setSel({ kind: 'layer', id: l.id })}>
                  <FontAwesomeIcon icon={LAYER_ICON[l.type]} className="layer-icon" />
                  <span className="grow">{l.name}</span>
                  <button className="icon-btn sm" disabled={i === 0} title="Vyššie" onClick={(e) => { e.stopPropagation(); shift(l.id, 1); }}><FontAwesomeIcon icon={faArrowUp} /></button>
                  <button className="icon-btn sm" disabled={i === top.length - 1} title="Nižšie" onClick={(e) => { e.stopPropagation(); shift(l.id, -1); }}><FontAwesomeIcon icon={faArrowDown} /></button>
                  <button className="icon-btn sm" title={l.hidden ? 'Zobraziť' : 'Skryť'} onClick={(e) => { e.stopPropagation(); setLayer(l.id, (x) => ({ ...x, hidden: !x.hidden })); }}><FontAwesomeIcon icon={l.hidden ? faEyeSlash : faEye} /></button>
                </div>
              ))}
            </div>
          )}

          {tab === 'captions' && (
            <>
              <div className="panel-tools">
                <input ref={file} type="file" accept=".srt,text/plain" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importSrt(f); }} />
                <button className="btn" onClick={() => file.current?.click()} title="Nahradiť titulky titulkami zo súboru .srt"><FontAwesomeIcon icon={faFileImport} />Import</button>
                <button className="btn" onClick={exportSrt} title="Stiahnuť titulky ako .srt (dajú sa vložiť do iného projektu)"><FontAwesomeIcon icon={faFileExport} />Export</button>
                <button className="btn" onClick={fromTranscript} title="Vyrobiť titulky znova z prepisu epizódy"><FontAwesomeIcon icon={faClosedCaptioning} />Z prepisu</button>
              </div>
              <div className="scroll">
                {!doc.layers.some((l) => l.type === 'captions' && !l.hidden) && <div className="warn">Titulky vo videu nevidno: projekt nemá zapnutú vrstvu Titulky. <button className="link" onClick={() => addLayer('captions')}>Pridať ju</button></div>}
                {!caps.length && <div className="dim pad">Žiadne titulky. Dvojklikom na riadok titulkov dole pridáš nový, alebo ich vyrob „Z prepisu“.</div>}
                {caps.map((c) => (
                  <CaptionRow key={c.id} c={c} on={c.id === selCap?.id} now={c === current} color={speakerColor(doc, c.speaker, ON_DARK)} name={c.speaker ? doc.speakers[c.speaker] || c.speaker : ''}
                    onPick={() => { setSel({ kind: 'caption', id: c.id }); seek(c.start + 1); }} onFocus={mark} onText={(text) => patch(c.id, (x) => withText(x, text), 'live')} />
                ))}
              </div>
            </>
          )}

          {tab === 'project' && (
            <div className="scroll pad form">
              <label>Popis príspevku
                <textarea className="field" rows={5} value={doc.description} onFocus={mark} onChange={(e) => live((d) => ({ ...d, description: e.target.value }))} placeholder="Text pod reel. Vo videu nie je, vidno ho v náhľade Instagramu." />
              </label>
              <button className="btn" onClick={() => navigator.clipboard.writeText(doc.description).then(() => say('Popis je v schránke.'), () => {})}><FontAwesomeIcon icon={faCopy} />Kopírovať popis</button>
              <div className="section-title">Hlasy</div>
              <div className="hint">Meno sa ukazuje nad titulkom, každý hlas má svoju farbu.</div>
              {speakers.map((s) => (
                <div key={s} className="speaker"><i style={{ background: speakerColor(doc, s, ON_DARK) }} /><span>{s}</span>
                  <input className="field" value={doc.speakers[s] ?? ''} onFocus={mark} onChange={(e) => live((d) => ({ ...d, speakers: { ...d.speakers, [s]: e.target.value } }))} placeholder="Meno" />
                </div>
              ))}
              <button className="btn" onClick={() => commit((d) => { let n = 1; while (speakerOrder(d).includes(`S${n}`)) n++; return { ...d, speakers: { ...d.speakers, [`S${n}`]: '' } }; })}><FontAwesomeIcon icon={faPlus} />Pridať hlas</button>
              <div className="section-title">Zdroj</div>
              <div className="hint">{doc.episode.show ? `${doc.episode.show} · ` : ''}{doc.episode.title}<br />{clock(doc.source.from)} – {clock(doc.source.to)} z epizódy · {Math.round(dur / 1000)} s</div>
            </div>
          )}
        </section>

        {/* ---------------- player */}
        <section className="player">
          <div className="panel-head"><span>Prehrávač</span><span className="dim">1080 × 1920 · {FPS} fps</span></div>
          <div className="stage-wrap">
            <div className="stage" ref={stage} onClick={toggle}>
              <Player ref={player} component={Clip} inputProps={inputProps} durationInFrames={frames} fps={FPS} compositionWidth={WIDTH} compositionHeight={HEIGHT}
                style={{ width: '100%', height: '100%' }} acknowledgeRemotionLicense spaceKeyToPlayOrPause={false} clickToPlay={false} doubleClickToFullscreen={false} />
              <InstaOverlay scale={scale} description={doc.description} insta={insta} zone={zone} />
            </div>
          </div>
          <div className="player-bar">
            <span className="time">{clock(ms, true)} <span className="dim">/ {clock(dur, true)}</span></span>
            <button className="play" onClick={toggle} title="Prehrať / stop (medzerník)"><FontAwesomeIcon icon={playing ? faPause : faPlay} /></button>
            <span className="player-right">
              <Chip on={insta} onChange={setInsta} icon={faMobileScreen} title="Ako to bude vyzerať v Instagrame: tlačidlá, účet a popis cez video">Instagram</Chip>
              <Chip on={zone} onChange={setZone} icon={faCropSimple} title="Rámik, v ktorom má ostať všetko dôležité">Bezpečná zóna</Chip>
            </span>
          </div>
        </section>

        {/* ---------------- right: the selected thing */}
        <section className="panel right">
          {selCap ? (
            <>
              <div className="panel-head"><span>Titulok</span><span className="dim">{clock(selCap.start, true)}</span></div>
              <div className="scroll pad form">
                <label>Text<textarea className="field" rows={3} value={selCap.text} onFocus={mark} onChange={(e) => patch(selCap.id, (x) => withText(x, e.target.value), 'live')} /></label>
                <div className="two">
                  <label>Začiatok<Num value={selCap.start} scale={1000} digits={2} step={0.05} unit="s" min={caps[caps.indexOf(selCap) - 1]?.end ?? 0} max={selCap.end - MIN_CAPTION_MS} onChange={(v) => patch(selCap.id, (x) => resized(x, v, x.end))} /></label>
                  <label>Koniec<Num value={selCap.end} scale={1000} digits={2} step={0.05} unit="s" min={selCap.start + MIN_CAPTION_MS} max={caps[caps.indexOf(selCap) + 1]?.start ?? dur} onChange={(v) => patch(selCap.id, (x) => resized(x, x.start, v))} /></label>
                </div>
                <label>Hlas
                  <Select value={selCap.speaker ?? ''} onChange={(v) => patch(selCap.id, (x) => ({ ...x, speaker: v || null }))}
                    options={[{ value: '', label: 'Bez mena' }, ...speakers.map((s) => ({ value: s, label: doc.speakers[s] ? `${doc.speakers[s]} (${s})` : s }))]} />
                </label>
                <div className="actions">
                  <button className="btn" onClick={() => patch(selCap.id, (x) => moved(x, Math.min(Math.max(ms, caps[caps.indexOf(selCap) - 1]?.end ?? 0), (caps[caps.indexOf(selCap) + 1]?.start ?? dur) - (x.end - x.start))))} title="Presunúť titulok tak, aby začínal na prehrávacej hlave">Začať tu</button>
                  <button className="btn" onClick={splitAt}><FontAwesomeIcon icon={faScissors} />Rozdeliť</button>
                  <button className="btn" onClick={mergeNext} disabled={caps.indexOf(selCap) === caps.length - 1}><FontAwesomeIcon icon={faObjectGroup} />Spojiť s ďalším</button>
                  <button className="btn danger" onClick={remove}><FontAwesomeIcon icon={faTrash} />Zmazať</button>
                </div>
                <div className="hint">Slová: {tokenize(selCap.text).length} · {((selCap.end - selCap.start) / 1000).toFixed(2)} s. Oprava preklepu nemení časy slov; iný počet slov ich rozloží nanovo.</div>
              </div>
            </>
          ) : selLayer ? (
            <>
              <div className="panel-head"><span><FontAwesomeIcon icon={LAYER_ICON[selLayer.type]} /> {LAYER_LABEL[selLayer.type]}</span><span className="dim">vrstva</span></div>
              <div className="scroll pad form">
                <label>Názov<input className="field" value={selLayer.name} onFocus={mark} onChange={(e) => setLayer(selLayer.id, (x) => ({ ...x, name: e.target.value }), 'live')} /></label>
                {fieldsOf(selLayer).map((f) => {
                  const v = selLayer.p[f.key];
                  const set = (val: string | number | boolean, how: 'commit' | 'live' = 'commit') => setLayer(selLayer.id, (x) => ({ ...x, p: { ...x.p, [f.key]: val } }), how);
                  if (f.kind === 'toggle') return <Switch key={f.key} on={v !== false} onChange={(on) => set(on)}>{f.label}</Switch>;
                  return (
                    <label key={f.key}>{f.label}
                      {f.kind === 'select' && <Select value={String(v ?? f.options[0].value)} options={f.options} onChange={(x) => set(x)} />}
                      {f.kind === 'number' && <Num value={typeof v === 'number' ? v : f.min} min={f.min} max={f.max} step={f.step} unit={f.unit} onChange={(x) => set(x)} />}
                      {f.kind === 'color' && <Color value={typeof v === 'string' ? v : '#FFFFFF'} onChange={(x) => set(x)} />}
                      {f.kind === 'text' && <textarea className="field" rows={3} value={String(v ?? '')} onFocus={mark} onChange={(e) => set(e.target.value, 'live')} />}
                    </label>
                  );
                })}
                <div className="section-title">Kedy je vo videu</div>
                <div className="two">
                  <label>Od<Num value={selLayer.start} scale={1000} digits={2} step={0.1} unit="s" min={0} max={Math.min(selLayer.end, dur) - MIN_CAPTION_MS} onChange={(v) => setLayer(selLayer.id, (x) => ({ ...x, start: v }))} /></label>
                  <label>Do<Num value={Math.min(selLayer.end, dur)} scale={1000} digits={2} step={0.1} unit="s" min={selLayer.start + MIN_CAPTION_MS} max={dur} onChange={(v) => setLayer(selLayer.id, (x) => ({ ...x, end: v }))} /></label>
                </div>
                <div className="actions">
                  <button className="btn" onClick={() => setLayer(selLayer.id, (x) => ({ ...x, start: 0, end: dur }))}>Celý klip</button>
                  <button className="btn" onClick={() => setLayer(selLayer.id, (x) => ({ ...x, hidden: !x.hidden }))}><FontAwesomeIcon icon={selLayer.hidden ? faEye : faEyeSlash} />{selLayer.hidden ? 'Zobraziť' : 'Skryť'}</button>
                  <button className="btn danger" onClick={remove}><FontAwesomeIcon icon={faTrash} />Zmazať</button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="panel-head"><span>Vlastnosti</span></div>
              <div className="scroll pad">
                <div className="hint">Vyber vrstvu alebo titulok (na časovej osi alebo vľavo) a tu sa ukáže, čo sa na ňom dá zmeniť.</div>
                <ul className="keys">
                  <li><kbd>Medzerník</kbd> prehrať / stop</li>
                  <li><kbd>←</kbd> <kbd>→</kbd> o snímku, so <kbd>Shift</kbd> o sekundu</li>
                  <li><kbd>Delete</kbd> zmazať vybrané</li>
                  <li><kbd>Ctrl</kbd> <kbd>Z</kbd> späť, <kbd>Ctrl</kbd> <kbd>Y</kbd> znova</li>
                  <li><kbd>Ctrl</kbd> + koliesko: priblížiť časovú os</li>
                  <li>dvojklik v riadku titulkov: nový titulok</li>
                </ul>
              </div>
            </>
          )}
        </section>
      </div>

      {/* ---------------- tools + timeline */}
      <div className="tools">
        <div className="tool-group">
          <button className="icon-btn" onClick={undo} disabled={!canUndo} title="Späť (Ctrl+Z)"><FontAwesomeIcon icon={faArrowRotateLeft} /></button>
          <button className="icon-btn" onClick={redo} disabled={!canRedo} title="Znova (Ctrl+Y)"><FontAwesomeIcon icon={faArrowRotateRight} /></button>
          <i className="sep" />
          <button className="tool" onClick={splitAt} title="Rozdeliť titulok na prehrávacej hlave"><FontAwesomeIcon icon={faScissors} />Rozdeliť</button>
          <button className="tool" onClick={() => addCaption(ms)} title="Nový titulok na prehrávacej hlave"><FontAwesomeIcon icon={faPlus} />Titulok</button>
          <button className="tool" onClick={() => addLayer('text')} title="Nový text na prehrávacej hlave"><FontAwesomeIcon icon={LAYER_ICON.text} />Text</button>
          <button className="tool" onClick={remove} disabled={!sel} title="Zmazať vybrané (Delete)"><FontAwesomeIcon icon={faTrash} />Zmazať</button>
        </div>
        <div className="tool-group">
          <button className="icon-btn" onClick={() => zoomBy(1 / 1.4)} title="Oddialiť"><FontAwesomeIcon icon={faMagnifyingGlassMinus} /></button>
          <input className="range" type="range" min={Math.log(10)} max={Math.log(400)} step={0.01} value={Math.log(pps)} onChange={(e) => setPps(Math.exp(Number(e.target.value)))} title="Priblíženie časovej osi" />
          <button className="icon-btn" onClick={() => zoomBy(1.4)} title="Priblížiť"><FontAwesomeIcon icon={faMagnifyingGlassPlus} /></button>
        </div>
      </div>
      <Timeline doc={doc} ms={ms} playing={playing} pps={pps} sel={sel} peaks={peaks} onSel={setSel} onSeek={seek} onMark={mark} onLive={live} onCommit={commit} onAdd={addCaption} onZoom={zoomBy} />
    </div>
  );
}

const CaptionRow = memo(function CaptionRow({ c, on, now, color, name, onPick, onFocus, onText }: {
  c: Caption; on: boolean; now: boolean; color: string; name: string; onPick: () => void; onFocus: () => void; onText: (t: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (now) ref.current?.scrollIntoView({ block: 'nearest' }); }, [now]);
  return (
    <div ref={ref} className={`caption${on ? ' on' : ''}${now ? ' now' : ''}`} onClick={onPick}>
      <div className="caption-head"><i style={{ background: color }} /><span className="time">{clock(c.start, true)}</span>{name && <span className="dim">{name}</span>}</div>
      <input value={c.text} spellCheck={false} onFocus={onFocus} onChange={(e) => onText(e.target.value)} onClick={(e) => e.stopPropagation()} onFocusCapture={onPick} />
    </div>
  );
});
