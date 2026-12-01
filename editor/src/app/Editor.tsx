// The editor of one project. Left: captions / templates / project. Middle: the live preview (the same component
// the renderer uses), optionally under an Instagram overlay. Right: the selected caption. Bottom: the timeline.
// Every change is saved to the curator a moment later; nothing here ever touches the transcript.
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowLeft, faArrowRotateLeft, faArrowRotateRight, faArrowUpRightFromSquare, faClosedCaptioning, faCopy, faDownload, faFileExport, faFileImport, faFilm,
  faMagnifyingGlassMinus, faMagnifyingGlassPlus, faObjectGroup, faPause, faPlay, faPlus, faScissors, faTrash,
} from '@fortawesome/free-solid-svg-icons';
import {
  FPS, HEIGHT, MIN_CAPTION_MS, WIDTH, captionsFromCues, captionsFromSentences, durationFrames, durationMs, merged, moved, parseSrt, resized, sorted, speakerOrder,
  split, spread, toSrt, tokenize, uid, withText, type Caption, type ClipDoc, type TemplateId,
} from '../doc';
import { Clip } from '../remotion/Clip';
import { ON_DARK, speakerColor } from '../remotion/parts';
import { api, authFetch, clock, downloadRender, embedded, fileName, loadAudio, loadTranscript, saveBlob, type Me, type Project, type RenderJob } from './api';
import { TemplateCards } from './App';
import { InstaOverlay } from './Insta';
import { Timeline } from './Timeline';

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
  useEffect(() => { api<Project>(`/api/clips/${id}`).then(setProject, (e: Error) => setErr(e.message)); }, [id]);
  if (err) return <div className="center"><div className="notice"><b>Projekt sa nepodarilo otvoriť</b><span>{err}</span><button className="btn" onClick={onBack}>Späť na projekty</button></div></div>;
  if (!project) return <div className="center dim">Otváram projekt…</div>;
  return <Loaded project={project} me={me} onBack={onBack} />;
}

type Tab = 'captions' | 'templates' | 'project';
type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

function Loaded({ project, onBack }: { project: Project; me: Me; onBack: () => void }) {
  const { doc, commit, live, mark, undo, redo, canUndo, canRedo } = useDoc(project.doc);
  const [name, setName] = useState(project.name);
  const [selected, setSelected] = useState<string | null>(null);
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
  const sel = caps.find((c) => c.id === selected) ?? null;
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
  const [save, setSave] = useState<SaveState>('saved');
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

  // ---- editing captions
  const patch = useCallback((cid: string, fn: (c: Caption) => Caption, how: 'commit' | 'live' = 'commit') =>
    (how === 'commit' ? commit : live)((d) => ({ ...d, captions: d.captions.map((c) => (c.id === cid ? fn(c) : c)) })), [commit, live]);
  const say = (text: string) => { setNote(text); setTimeout(() => setNote((n) => (n === text ? '' : n)), 3500); };

  const splitAt = () => {
    const c = sel && ms > sel.start && ms < sel.end ? sel : current;
    if (!c) return say('Postav prehrávaciu hlavu do titulku, ktorý chceš rozdeliť.');
    const two = split(c, ms);
    if (!two) return say('Titulok s jedným slovom sa rozdeliť nedá.');
    commit((d) => ({ ...d, captions: d.captions.flatMap((x) => (x.id === c.id ? two : [x])) }));
    setSelected(two[1].id);
  };
  const mergeNext = () => {
    if (!sel) return;
    const next = caps[caps.indexOf(sel) + 1];
    if (!next) return;
    commit((d) => ({ ...d, captions: d.captions.flatMap((x) => (x.id === sel.id ? [merged(sel, next)] : x.id === next.id ? [] : [x])) }));
  };
  const remove = useCallback(() => {
    if (!selected) return;
    commit((d) => ({ ...d, captions: d.captions.filter((x) => x.id !== selected) }));
    setSelected(null);
  }, [selected, commit]);
  const addAt = useCallback((t: number) => {
    commit((d) => {
      const list = sorted(d.captions);
      if (list.some((c) => t >= c.start && t < c.end)) return d;
      const next = list.find((c) => c.start > t);
      const end = Math.min(t + 1500, next ? next.start : durationMs(d));
      if (end - t < MIN_CAPTION_MS) return d;
      const prev = [...list].reverse().find((c) => c.end <= t);
      const c: Caption = { id: uid(), start: Math.round(t), end: Math.round(end), text: 'Nový titulok', speaker: prev?.speaker ?? null, words: spread(['Nový', 'titulok'], t, end) };
      setTimeout(() => setSelected(c.id));
      return { ...d, captions: [...d.captions, c] };
    });
  }, [commit]);

  // ---- keys
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { if (typing) return; e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { if (typing) return; e.preventDefault(); redo(); return; }
      if (typing) return;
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
    if (!window.confirm(`Nahradiť ${doc.captions.length} titulkov ${captions.length} titulkami zo súboru?${inEpisodeTime ? '\n\nČasy v súbore sú v čase celej epizódy: posunú sa na začiatok klipu.' : ''}`)) return;
    commit((d) => ({ ...d, captions }));
    setSelected(null);
  };
  const exportSrt = () => saveBlob(new Blob([toSrt(doc.captions)], { type: 'application/x-subrip;charset=utf-8' }), `${fileName(name)}.srt`);
  const fromTranscript = async () => {
    try {
      const t = await loadTranscript(doc.episode.id);
      const captions = captionsFromSentences(t.sentences, doc.source.from, doc.source.to);
      if (!captions.length) return say('Prepis v tomto úseku nemá žiadne slová.');
      if (!window.confirm(`Vyrobiť titulky znova z prepisu? Tvojich ${doc.captions.length} titulkov sa nahradí (dá sa vrátiť cez Späť).`)) return;
      commit((d) => ({ ...d, captions, speakers: { ...t.speakerNames, ...d.speakers } }));
      setSelected(null);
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
  const openTab = (t: Tab) => { if (t === 'templates') setThumbFrame(frame); setTab(t); };
  const speakers = speakerOrder(doc);

  return (
    <div className="editor">
      {/* ---------------- top bar */}
      <div className="bar">
        <div className="row grow">
          <button className="btn-ghost" onClick={back} title="Späť na projekty"><FontAwesomeIcon icon={faArrowLeft} /></button>
          <input className="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Názov klipu" />
          <span className={`save ${save}`}>{save === 'saved' ? 'Uložené' : save === 'saving' ? 'Ukladám…' : save === 'error' ? 'Neuložené!' : 'Zmeny…'}</span>
          {save === 'error' && <button className="btn" onClick={flush}>Uložiť znova</button>}
          {note && <span className="note">{note}</span>}
        </div>
        <div className="row">
          <input ref={file} type="file" accept=".srt,text/plain" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importSrt(f); }} />
          <button className="btn" onClick={() => file.current?.click()} title="Nahradiť titulky titulkami zo súboru .srt"><FontAwesomeIcon icon={faFileImport} />Import SRT</button>
          <button className="btn" onClick={exportSrt} title="Stiahnuť titulky ako .srt (dajú sa vložiť do iného projektu)"><FontAwesomeIcon icon={faFileExport} />Export SRT</button>
          <button className="btn" onClick={fromTranscript} title="Vyrobiť titulky znova z prepisu epizódy"><FontAwesomeIcon icon={faClosedCaptioning} />Z prepisu</button>
          {embedded && <a className="btn" href={`/editor?project=${project.id}`} target="_blank" rel="noreferrer" title="Otvoriť na celú obrazovku"><FontAwesomeIcon icon={faArrowUpRightFromSquare} /></a>}
          <select className="field small" value={quality} onChange={(e) => setQuality(e.target.value as '1080' | '720')} disabled={busy} title="Rozlíšenie videa">
            <option value="1080">1080 × 1920</option>
            <option value="720">720 × 1280 (rýchlejšie)</option>
          </select>
          {busy
            ? <span className="render"><span className="render-bar"><i style={{ width: `${Math.round((job?.progress ?? 0) * 100)}%` }} /></span>{job?.state === 'queued' ? `Čaká v rade (${job.waiting})` : `Renderujem ${Math.round((job?.progress ?? 0) * 100)} %`}</span>
            : <button className="btn-primary" onClick={startRender} disabled={!audioUrl}><FontAwesomeIcon icon={faFilm} />Vyrenderovať MP4</button>}
          {job?.state === 'done' && <button className="btn" onClick={() => downloadRender(job).catch((e: Error) => say(e.message))}><FontAwesomeIcon icon={faDownload} />Stiahnuť</button>}
        </div>
      </div>
      {job?.state === 'error' && <div className="error">Render zlyhal: {job.error}</div>}
      {audioErr && <div className="error">Zvuk sa nepodarilo načítať: {audioErr}</div>}

      <div className="work">
        {/* ---------------- left */}
        <div className="panel left">
          <div className="tabs">
            <button className={tab === 'captions' ? 'on' : ''} onClick={() => openTab('captions')}>Titulky <span className="count">{caps.length}</span></button>
            <button className={tab === 'templates' ? 'on' : ''} onClick={() => openTab('templates')}>Šablóny</button>
            <button className={tab === 'project' ? 'on' : ''} onClick={() => openTab('project')}>Projekt</button>
          </div>
          {tab === 'captions' && (
            <div className="scroll">
              {!caps.length && <div className="dim pad">Žiadne titulky. Dvojklikom na stopu dole pridáš nový, alebo ich vyrob „Z prepisu“.</div>}
              {caps.map((c) => (
                <CaptionRow key={c.id} c={c} on={c.id === selected} now={c === current} color={speakerColor(doc, c.speaker, ON_DARK)} name={c.speaker ? doc.speakers[c.speaker] || c.speaker : ''}
                  onPick={() => { setSelected(c.id); seek(c.start + 1); }} onFocus={mark} onText={(text) => patch(c.id, (x) => withText(x, text), 'live')} />
              ))}
            </div>
          )}
          {tab === 'templates' && (
            <div className="scroll pad">
              <TemplateCards value={doc.template} doc={doc} frame={thumbFrame} onChange={(t: TemplateId) => commit((d) => (d.template === t ? d : { ...d, template: t }))} />
              <div className="dim small">Titulky sú vrstva projektu: pri zmene šablóny ostávajú, mení sa len to, ako vyzerajú.</div>
            </div>
          )}
          {tab === 'project' && (
            <div className="scroll pad form">
              <label>Nadpis vo videu<input className="field" value={doc.headline} onFocus={mark} onChange={(e) => live((d) => ({ ...d, headline: e.target.value }))} placeholder="Napr. O ČOM JE TLIS (nepovinné)" /></label>
              <label>Popis príspevku
                <textarea className="field" rows={4} value={doc.description} onFocus={mark} onChange={(e) => live((d) => ({ ...d, description: e.target.value }))} placeholder="Text pod reel. Vo videu nie je, vidno ho v náhľade Instagramu." />
              </label>
              <button className="btn" onClick={() => navigator.clipboard.writeText(doc.description).then(() => say('Popis je v schránke.'), () => {})}><FontAwesomeIcon icon={faCopy} />Kopírovať popis</button>
              <div className="section-title">Hlasy</div>
              <div className="dim small">Meno sa ukazuje nad titulkom, každý hlas má svoju farbu.</div>
              {speakers.map((s) => (
                <label key={s} className="speaker"><i style={{ background: speakerColor(doc, s, ON_DARK) }} /><span>{s}</span>
                  <input className="field" value={doc.speakers[s] ?? ''} onFocus={mark} onChange={(e) => live((d) => ({ ...d, speakers: { ...d.speakers, [s]: e.target.value } }))} placeholder="Meno" />
                </label>
              ))}
              <button className="btn" onClick={() => commit((d) => { let n = 1; while (speakerOrder(d).includes(`S${n}`)) n++; return { ...d, speakers: { ...d.speakers, [`S${n}`]: '' } }; })}><FontAwesomeIcon icon={faPlus} />Pridať hlas</button>
              <div className="section-title">Zdroj</div>
              <div className="dim small">{doc.episode.show ? `${doc.episode.show} · ` : ''}{doc.episode.title}<br />{clock(doc.source.from)} – {clock(doc.source.to)} z epizódy · {Math.round(dur / 1000)} s</div>
            </div>
          )}
        </div>

        {/* ---------------- preview */}
        <div className="stage-wrap">
          <div className="stage" ref={stage} onClick={toggle}>
            <Player ref={player} component={Clip} inputProps={inputProps} durationInFrames={frames} fps={FPS} compositionWidth={WIDTH} compositionHeight={HEIGHT}
              style={{ width: '100%', height: '100%' }} acknowledgeRemotionLicense spaceKeyToPlayOrPause={false} clickToPlay={false} doubleClickToFullscreen={false} />
            <InstaOverlay scale={scale} description={doc.description} insta={insta} zone={zone} />
          </div>
        </div>

        {/* ---------------- right */}
        <div className="panel right">
          {sel ? (
            <div className="scroll pad form">
              <div className="section-title">Titulok</div>
              <label>Text<textarea className="field" rows={3} value={sel.text} onFocus={mark} onChange={(e) => patch(sel.id, (x) => withText(x, e.target.value), 'live')} /></label>
              <div className="row">
                <label className="grow">Začiatok (s)<Num value={sel.start} min={caps[caps.indexOf(sel) - 1]?.end ?? 0} max={sel.end - MIN_CAPTION_MS} onChange={(v) => patch(sel.id, (x) => resized(x, v, x.end))} /></label>
                <label className="grow">Koniec (s)<Num value={sel.end} min={sel.start + MIN_CAPTION_MS} max={caps[caps.indexOf(sel) + 1]?.start ?? dur} onChange={(v) => patch(sel.id, (x) => resized(x, x.start, v))} /></label>
              </div>
              <label>Hlas
                <select className="field" value={sel.speaker ?? ''} onChange={(e) => patch(sel.id, (x) => ({ ...x, speaker: e.target.value || null }))}>
                  <option value="">bez mena</option>
                  {speakers.map((s) => <option key={s} value={s}>{doc.speakers[s] ? `${doc.speakers[s]} (${s})` : s}</option>)}
                </select>
              </label>
              <div className="row wrap">
                <button className="btn" onClick={() => patch(sel.id, (x) => moved(x, Math.min(Math.max(ms, caps[caps.indexOf(sel) - 1]?.end ?? 0), (caps[caps.indexOf(sel) + 1]?.start ?? dur) - (x.end - x.start))))} title="Presunúť titulok tak, aby začínal na prehrávacej hlave">Začať tu</button>
                <button className="btn" onClick={splitAt}><FontAwesomeIcon icon={faScissors} />Rozdeliť</button>
                <button className="btn" onClick={mergeNext} disabled={caps.indexOf(sel) === caps.length - 1}><FontAwesomeIcon icon={faObjectGroup} />Spojiť s ďalším</button>
                <button className="btn danger" onClick={remove}><FontAwesomeIcon icon={faTrash} />Zmazať</button>
              </div>
              <div className="dim small">Slová: {tokenize(sel.text).length} · {((sel.end - sel.start) / 1000).toFixed(2)} s. Oprava preklepu nemení časy slov; iný počet slov ich rozloží nanovo.</div>
            </div>
          ) : (
            <div className="scroll pad dim small">
              <div className="section-title">Titulok</div>
              Vyber titulok v zozname alebo na stope. Potiahnutím ho posunieš, za okraj ho skrátiš alebo predĺžiš.
              <ul className="keys">
                <li><kbd>Medzerník</kbd> prehrať / stop</li>
                <li><kbd>←</kbd> <kbd>→</kbd> o snímku (so Shift o sekundu)</li>
                <li><kbd>Delete</kbd> zmazať titulok</li>
                <li><kbd>Ctrl</kbd>+<kbd>Z</kbd> späť, <kbd>Ctrl</kbd>+<kbd>Y</kbd> znova</li>
                <li>dvojklik na stopu: nový titulok</li>
              </ul>
            </div>
          )}
        </div>
      </div>

      {/* ---------------- transport + timeline */}
      <div className="transport">
        <div className="row">
          <button className="btn round" onClick={toggle} title="Prehrať / stop (medzerník)"><FontAwesomeIcon icon={playing ? faPause : faPlay} /></button>
          <span className="time">{clock(ms, true)} <span className="dim">/ {clock(dur, true)}</span></span>
          <button className="btn-ghost" onClick={undo} disabled={!canUndo} title="Späť (Ctrl+Z)"><FontAwesomeIcon icon={faArrowRotateLeft} /></button>
          <button className="btn-ghost" onClick={redo} disabled={!canRedo} title="Znova (Ctrl+Y)"><FontAwesomeIcon icon={faArrowRotateRight} /></button>
          <button className="btn-ghost" onClick={splitAt} title="Rozdeliť titulok na prehrávacej hlave"><FontAwesomeIcon icon={faScissors} />Rozdeliť</button>
          <button className="btn-ghost" onClick={() => addAt(ms)} title="Nový titulok na prehrávacej hlave"><FontAwesomeIcon icon={faPlus} />Titulok</button>
          <button className="btn-ghost" onClick={remove} disabled={!sel} title="Zmazať vybraný titulok (Delete)"><FontAwesomeIcon icon={faTrash} /></button>
        </div>
        <div className="row">
          <label className="check"><input type="checkbox" checked={insta} onChange={(e) => setInsta(e.target.checked)} />Instagram</label>
          <label className="check"><input type="checkbox" checked={zone} onChange={(e) => setZone(e.target.checked)} />Bezpečná zóna</label>
          <button className="btn-ghost" onClick={() => setPps((p) => Math.max(12, p / 1.4))} title="Oddialiť"><FontAwesomeIcon icon={faMagnifyingGlassMinus} /></button>
          <button className="btn-ghost" onClick={() => setPps((p) => Math.min(400, p * 1.4))} title="Priblížiť"><FontAwesomeIcon icon={faMagnifyingGlassPlus} /></button>
        </div>
      </div>
      <Timeline doc={doc} ms={ms} playing={playing} pps={pps} selected={selected} peaks={peaks} onSelect={setSelected} onSeek={seek} onMark={mark} onLive={live} onAdd={addAt} />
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
      <input value={c.text} onFocus={onFocus} onChange={(e) => onText(e.target.value)} onClick={(e) => e.stopPropagation()} onFocusCapture={onPick} />
    </div>
  );
});

/** Seconds with two decimals; the value is taken when the field is left or Enter is pressed. */
function Num({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (ms: number) => void }) {
  const [text, setText] = useState((value / 1000).toFixed(2));
  useEffect(() => setText((value / 1000).toFixed(2)), [value]);
  const done = () => {
    const v = Math.round(Number(text.replace(',', '.')) * 1000);
    if (!Number.isFinite(v)) return setText((value / 1000).toFixed(2));
    const next = Math.min(Math.max(v, min), max);
    if (next !== value) onChange(next); else setText((value / 1000).toFixed(2));
  };
  return <input className="field" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />;
}
