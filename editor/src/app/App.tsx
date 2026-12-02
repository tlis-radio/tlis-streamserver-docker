// TLIS Strih: the shell. Checks the curator's login, then shows one of these screens:
//   the list of projects
//   new project: FIRST what it starts from, full screen (blank, or a template)
//                blank    → the editor opens at once: no episode, no tracks, nothing
//                template → then which episode and which part of it, and the project is made
//   the editor of one project
// The address says which: /editor?project=7, or /editor?episode=396&from=61000&to=95000 (sent from Prepisovňa:
// the part is already chosen, so picking what to start from makes the project).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Player, Thumbnail } from '@remotion/player';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faChevronRight, faCopy, faFolder, faFolderOpen, faFolderPlus, faLayerGroup, faMagnifyingGlass, faPen, faPlus, faScissors, faTrash } from '@fortawesome/free-solid-svg-icons';
import {
  BLANK, FPS, HEIGHT, MAX_MS, PRESETS, WIDTH, blankDoc, captionsFromSentences, durationFrames, durationMs, migrate, presetName, presetTracks, sampleDoc, withPreset,
  type ClipDoc, type Episode,
} from '../doc';
import { Clip } from '../remotion/Clip';
import { api, clock, embedded, loadTranscript, onLoginChange, tokens, type ArchiveRow, type LibTrack, type Me, type Project, type ProjectRow, type TranscriptData } from './api';
import { Editor } from './Editor';
import { DialogHost, Help, ModeSwitch, confirmBox, inputBox } from './ui';

type Given = { episode: string; from?: number; to?: number };
type Screen = { at: 'home' } | { at: 'new'; given?: Given } | { at: 'project'; id: number };

function screenFromUrl(): Screen {
  const q = new URLSearchParams(window.location.search);
  if (q.get('project')) return { at: 'project', id: Number(q.get('project')) };
  if (q.get('episode')) return { at: 'new', given: { episode: q.get('episode')!, from: q.get('from') ? Number(q.get('from')) : undefined, to: q.get('to') ? Number(q.get('to')) : undefined } };
  return { at: 'home' };
}

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [screen, setScreen] = useState<Screen>(screenFromUrl);

  const check = useCallback(() => {
    if (!tokens.get()) return setMe(null);
    api<Me>('/api/me').then(setMe, () => setMe(null));
  }, []);
  useEffect(check, [check]);
  // the curator logged out (or in) somewhere: follow it at once
  useEffect(() => onLoginChange(() => { if (!tokens.get()) setMe(null); else if (!me) check(); }), [me, check]);

  const go = useCallback((s: Screen) => {
    setScreen(s);
    const q = new URLSearchParams();
    if (embedded) q.set('embed', '1');
    if (s.at === 'project') q.set('project', String(s.id));
    window.history.replaceState(null, '', `/editor${q.size ? `?${q}` : ''}`);
    if (embedded) window.parent.postMessage({ type: 'tlis-editor-route', project: s.at === 'project' ? s.id : null }, window.location.origin);
  }, []);

  if (me === undefined) return <div className="center dim">Načítavam…</div>;
  if (!me) {
    // on its own the editor has no login screen: the curator has one, and brings you back here
    if (!embedded) { window.location.replace(`/#/editor${window.location.search}`); return null; }
    return <div className="center"><div className="notice"><b>Odhlásený</b><span>Prihlás sa v Kurátorovi, Strih sa odomkne sám.</span></div></div>;
  }
  if (!me.allowed) return <div className="center"><div className="notice"><b>Bez prístupu</b><span>{me.name}, tvoja rola zatiaľ nemá prístup do Kurátora.</span></div></div>;

  return (
    <>
      <DialogHost />
      {screen.at === 'project' ? <Editor key={screen.id} id={screen.id} me={me} onBack={() => go({ at: 'home' })} onOpen={(id) => go({ at: 'project', id })} />
        : screen.at === 'new' ? <NewProject given={screen.given} onCancel={() => go({ at: 'home' })} onCreated={(id) => go({ at: 'project', id })} />
          : <Home me={me} onOpen={(id) => go({ at: 'project', id })} onNew={() => go({ at: 'new' })} />}
    </>
  );
}

// ---------------------------------------------------------------- projects

/** The folder the list was last in (also where a new project goes), remembered in this tab. */
const DIR_KEY = 'tlis-strih-dir';
export const lastDir = () => sessionStorage.getItem(DIR_KEY) ?? '';
const parentOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const DRAG = 'application/x-tlis-clip';

/** What can be dropped on a folder: dragged project cards (their ids). */
function dropTarget(path: string, over: string | null, setOver: (p: string | null) => void, onDrop: (ids: number[], folder: string) => void) {
  return {
    'data-over': over === path ? '' : undefined,
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== path) setOver(path); } },
    onDragLeave: () => { if (over === path) setOver(null); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(null); const ids = (e.dataTransfer.getData(DRAG) || '').split(',').map(Number).filter(Boolean); if (ids.length) onDrop(ids, path); },
  };
}

// Projects in folders, like the curator's library: the tree on the left, the open folder's subfolders and projects
// on the right. A card is dragged onto a folder (in the tree, a tile or the path) to move it. The list follows
// changes made elsewhere (an agent, a colleague) on its own.
function Home({ me, onOpen, onNew }: { me: Me; onOpen: (id: number) => void; onNew: () => void }) {
  const [rows, setRows] = useState<ProjectRow[] | null>(null);
  const [err, setErr] = useState('');
  const [dir, setDirState] = useState(lastDir);
  const setDir = (p: string) => { sessionStorage.setItem(DIR_KEY, p); setDirState(p); };
  /** folders made here that have no project in them yet */
  const [made, setMade] = useState<string[]>([]);
  const [over, setOver] = useState<string | null>(null);
  const stamp = useRef('');
  const load = useCallback(() => api<ProjectRow[]>('/api/clips').then(setRows, (e: Error) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  // live: a cheap check every 2.5 s, the whole list only when something changed
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const r = await api<{ stamp: string }>('/api/clips?stamp=1');
        if (alive && stamp.current && r.stamp !== stamp.current) load();
        stamp.current = r.stamp;
      } catch { /* the next tick tries again */ }
    };
    tick();
    const t = setInterval(tick, 2500);
    return () => { alive = false; clearInterval(t); };
  }, [load]);
  // the library's addresses, so pictures and videos show in the thumbnails
  const [assets, setAssets] = useState<Record<string, string>>({});
  useEffect(() => { api<LibTrack[]>('/api/tracks?all=1').then((t) => setAssets(Object.fromEntries(t.map((x) => [`lib:${x.id}`, x.previewUrl]))), () => {}); }, []);
  const cms = (me.cmsUrl ?? 'https://cms.tlis.sk').replace(/\/$/, '');

  // every folder: those of the projects, their parents, and the ones made here; with how many projects are inside
  const folders = useMemo(() => {
    const count = new Map<string, number>();
    const add = (path: string, n: number) => { const parts = path ? path.split('/') : []; for (let i = 1; i <= parts.length; i++) { const k = parts.slice(0, i).join('/'); count.set(k, (count.get(k) ?? 0) + n); } };
    for (const p of rows ?? []) add(p.folder, 1);
    for (const m of [...made, dir]) add(m, 0);
    return [...count].map(([path, n]) => ({ path, n })).sort((a, b) => a.path.localeCompare(b.path, 'sk'));
  }, [rows, made, dir]);
  const here = (rows ?? []).filter((p) => p.folder === dir);
  const subs = folders.filter((f) => f.path && parentOf(f.path) === dir);

  const run = async (p: Promise<unknown>) => { try { await p; await load(); } catch (e) { setErr((e as Error).message); } };
  const move = (ids: number[], folder: string) => run(api('/api/clips', { method: 'PATCH', json: { ids, folder } }));
  const remove = async (p: ProjectRow) => {
    if (!await confirmBox({ title: `Zmazať projekt „${p.name}“?`, text: 'Nedá sa to vrátiť.', ok: 'Zmazať', danger: true })) return;
    run(api(`/api/clips/${p.id}`, { method: 'DELETE' }));
  };
  const duplicate = (p: ProjectRow) => run(api('/api/clips', { method: 'POST', json: { duplicate: p.id } }));
  const newFolder = async () => {
    const n = await inputBox({ title: 'Nový priečinok', ok: 'Vytvoriť' });
    if (!n) return;
    const path = [dir, n.replace(/\//g, ' ')].filter(Boolean).join('/');
    setMade((m) => [...m, path]);
    setDir(path);
  };
  const renameFolder = async (path: string) => {
    const n = await inputBox({ title: 'Premenovať priečinok', value: baseOf(path), ok: 'Premenovať' });
    if (!n || n === baseOf(path)) return;
    const to = [parentOf(path), n.replace(/\//g, ' ')].filter(Boolean).join('/');
    setMade((m) => m.map((x) => (x === path || x.startsWith(`${path}/`) ? to + x.slice(path.length) : x)));
    if (dir === path || dir.startsWith(`${path}/`)) setDir(to + dir.slice(path.length));
    if ((rows ?? []).some((p) => p.folder === path || p.folder.startsWith(`${path}/`))) run(api('/api/clips', { method: 'PATCH', json: { rename: { from: path, to } } }));
  };
  const drop = (path: string) => dropTarget(path, over, setOver, move);
  const crumbs = dir ? dir.split('/').map((_, i, a) => a.slice(0, i + 1).join('/')) : [];

  return (
    <div className="page">
      <div className="bar">
        <div className="bar-title"><FontAwesomeIcon icon={faScissors} /> Strih</div>
        <div className="row">
          <ModeSwitch />
          <button className="btn" onClick={newFolder}><FontAwesomeIcon icon={faFolderPlus} />Priečinok</button>
          <button className="btn-primary" onClick={onNew}><FontAwesomeIcon icon={faPlus} />Nový projekt</button>
        </div>
      </div>
      {err && <div className="error" onClick={() => setErr('')}>{err}</div>}
      <div className="home">
        <nav className="tree">
          <button className={`tree-node${dir === '' ? ' on' : ''}`} onClick={() => setDir('')} {...drop('')}>
            <FontAwesomeIcon icon={faLayerGroup} /><span>Projekty</span><em>{rows?.length ?? ''}</em>
          </button>
          {folders.map((f) => (
            <button key={f.path} className={`tree-node${dir === f.path ? ' on' : ''}`} style={{ paddingLeft: 10 + f.path.split('/').length * 14 }} onClick={() => setDir(f.path)} {...drop(f.path)}>
              <FontAwesomeIcon icon={dir === f.path ? faFolderOpen : faFolder} /><span>{baseOf(f.path)}</span><em>{f.n || ''}</em>
            </button>
          ))}
        </nav>
        <div className="home-main">
          <div className="crumbs">
            <button {...drop('')} onClick={() => setDir('')}>Projekty</button>
            {crumbs.map((c) => (
              <React.Fragment key={c}><FontAwesomeIcon icon={faChevronRight} /><button {...drop(c)} onClick={() => setDir(c)}>{baseOf(c)}</button></React.Fragment>
            ))}
            {dir && <button className="icon-btn" title="Premenovať priečinok" onClick={() => renameFolder(dir)}><FontAwesomeIcon icon={faPen} /></button>}
          </div>
          {rows && !rows.length && !dir && (
            <div className="empty">
              <b>Zatiaľ žiadny projekt</b>
              <span>Začni prázdnym projektom alebo šablónou. Dá sa aj z Prepisovne: označ vety a stlač „Do strihu“.</span>
              <button className="btn-primary" onClick={onNew}><FontAwesomeIcon icon={faPlus} />Nový projekt</button>
            </div>
          )}
          {rows && dir && !here.length && !subs.length && <div className="empty"><b>Prázdny priečinok</b><span>Pretiahni sem projekty alebo založ nový.</span></div>}
          <div className="projects">
            {subs.map((f) => (
              <div key={f.path} className="project folder" onClick={() => setDir(f.path)} {...drop(f.path)}>
                <div className="folder-icon"><FontAwesomeIcon icon={faFolder} /></div>
                <div className="project-body">
                  <div className="project-name">{baseOf(f.path)}</div>
                  <div className="dim small">{f.n} {f.n === 1 ? 'projekt' : f.n >= 2 && f.n <= 4 ? 'projekty' : 'projektov'}</div>
                </div>
                <button className="icon-btn" title="Premenovať" onClick={(e) => { e.stopPropagation(); renameFolder(f.path); }}><FontAwesomeIcon icon={faPen} /></button>
              </div>
            ))}
            {here.map((p) => (
              <div key={p.id} className="project" onClick={() => onOpen(p.id)} draggable
                onDragStart={(e) => { e.dataTransfer.setData(DRAG, String(p.id)); e.dataTransfer.effectAllowed = 'move'; }}>
                <ProjectThumb row={p} assets={assets} cms={cms} />
                <div className="project-body">
                  <div className="project-name">{p.name}</div>
                  <div className="dim small">{p.episodeTitle ?? 'bez epizódy'}</div>
                  <div className="dim small">{clock(p.durationMs)} · {p.captions} titulkov · {p.updatedByName ?? p.ownerName ?? ''}{p.updatedByAgent ? ' (agent)' : ''} · {new Date(p.updatedAt).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
                </div>
                <button className="icon-btn" title="Duplikovať" onClick={(e) => { e.stopPropagation(); duplicate(p); }}><FontAwesomeIcon icon={faCopy} /></button>
                {(me.manageAll || p.ownerId === me.id) && <button className="icon-btn" title="Zmazať" onClick={(e) => { e.stopPropagation(); remove(p); }}><FontAwesomeIcon icon={faTrash} /></button>}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** projects already loaded for their thumbnail: id → [updatedAt, doc] */
const thumbDocs = new Map<number, [number, ClipDoc]>();

/** A real frame of the project, a little after its first caption (or a third of the way in), loaded when the
 *  row comes into view. */
function ProjectThumb({ row, assets, cms }: { row: ProjectRow; assets: Record<string, string>; cms: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const cached = thumbDocs.get(row.id);
  const [doc, setDoc] = useState<ClipDoc | null>(cached && cached[0] === row.updatedAt ? cached[1] : null);
  useEffect(() => {
    if (doc || !ref.current) return;
    let alive = true;
    const io = new IntersectionObserver((e) => {
      if (!e.some((x) => x.isIntersecting)) return;
      io.disconnect();
      api<Project>(`/api/clips/${row.id}`).then((p) => { const d = migrate(p.doc); thumbDocs.set(row.id, [row.updatedAt, d]); if (alive) setDoc(d); }, () => {});
    });
    io.observe(ref.current);
    return () => { alive = false; io.disconnect(); };
  }, [row.id, row.updatedAt, doc]);
  const urls = useMemo(() => {
    if (!doc) return assets;
    const out: Record<string, string> = { ...assets };
    for (const t of doc.tracks) for (const i of t.items) { const a = String(i.p.asset ?? ''); if (a.startsWith('cms:')) out[a] = `${cms}/assets/${a.slice(4)}`; }
    return out;
  }, [doc, assets, cms]);
  const frames = doc ? Math.max(2, durationFrames(doc)) : 2;
  const first = doc ? [...doc.captions].sort((a, b) => a.start - b.start)[0] : undefined;
  const at = doc ? Math.min(frames - 1, Math.round(((first ? first.start + 600 : durationMs(doc) / 3) / 1000) * FPS)) : 0;
  return (
    <div className="project-thumb real" ref={ref}>
      {doc && (doc.tracks.length
        ? <Thumbnail component={Clip} inputProps={{ doc, audioUrl: null, assets: urls }} compositionWidth={WIDTH} compositionHeight={HEIGHT} fps={FPS} durationInFrames={frames} frameToDisplay={at} style={{ width: '100%', height: '100%' }} />
        : <span className="dim small">prázdny</span>)}
    </div>
  );
}

// ---------------------------------------------------------------- what a project starts from

/** One template as a card: a still, and the real thing playing while the pointer is over it. */
function TemplateCard({ id, name, hint, doc, frame, on, onPick }: { id: string; name: string; hint: string; doc: ClipDoc; frame: number; on?: boolean; onPick: () => void }) {
  const [hover, setHover] = useState(false);
  const frames = Math.max(2, durationFrames(doc));
  return (
    <button type="button" className={on ? 'template on' : 'template'} onClick={onPick} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} data-id={id}>
      <div className="template-thumb">
        {hover
          ? <Player component={Clip} inputProps={{ doc, audioUrl: null }} durationInFrames={frames} fps={FPS} compositionWidth={WIDTH} compositionHeight={HEIGHT} style={{ width: '100%' }} autoPlay loop acknowledgeRemotionLicense />
          : <Thumbnail component={Clip} inputProps={{ doc, audioUrl: null }} compositionWidth={WIDTH} compositionHeight={HEIGHT} fps={FPS} durationInFrames={frames} frameToDisplay={Math.min(frame, frames - 1)} style={{ width: '100%' }} />}
      </div>
      <div className="template-name">{name}</div>
      <div className="template-hint">{hint}</div>
    </button>
  );
}

/** The templates as cards (the editor's Šablóny tab): each shows this project wearing the template. */
export function TemplateCards({ value, onChange, doc, frame }: { value: string; onChange: (t: string) => void; doc: ClipDoc; frame: number }) {
  // without captions of its own a project would show an empty card: borrow the sample's words for the picture
  const base = doc.captions.length ? doc : { ...doc, captions: sampleDoc().captions, speakers: sampleDoc().speakers };
  return (
    <div className="templates">
      {PRESETS.map((t) => <TemplateCard key={t.id} id={t.id} name={t.name} hint={t.hint} doc={withPreset(base, t.id)} frame={doc.captions.length ? frame : 70} on={value === t.id} onPick={() => onChange(t.id)} />)}
    </div>
  );
}

function NewProject({ given, onCancel, onCreated }: { given?: Given; onCancel: () => void; onCreated: (id: number) => void }) {
  const [template, setTemplate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const create = async (id: string, src?: Picked) => {
    setBusy(true); setErr('');
    try {
      let doc: ClipDoc = blankDoc();
      let name = 'Nový projekt';
      if (src) {
        const dur = src.source.to - src.source.from;
        name = src.episode.title;
        doc = {
          ...doc, template: id, episode: src.episode, source: src.source, tracks: presetTracks(id, dur),
          description: [src.episode.show, src.episode.title].filter(Boolean).join(' · '),
          // a template shows captions, so it gets them; a blank project gets nothing it was not asked for
          speakers: id === BLANK ? {} : { ...src.data.speakerNames },
          captions: id === BLANK ? [] : captionsFromSentences(src.data.sentences, src.source.from, src.source.to),
        };
      }
      const p = await api<Project>('/api/clips', { method: 'POST', json: { name, doc, folder: lastDir() } });
      onCreated(p.id);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  // a template needs an episode: the second step (skipped when Prepisovňa already sent the part)
  if (template && template !== BLANK) {
    return <SourcePicker title={`Šablóna ${presetName(template)}: z ktorej epizódy a ktorý úsek?`} ok={busy ? 'Vytváram…' : 'Vytvoriť projekt'} busy={busy} error={err}
      init={given} onCancel={() => setTemplate(null)} onDone={(src) => create(template, src)} />;
  }
  const pick = (id: string) => { if (busy) return; if (id === BLANK && !given) create(BLANK); else setTemplate(id); };

  return (
    <div className="page gallery-page">
      <div className="bar">
        <div className="bar-title"><button className="icon-btn" onClick={onCancel} title="Späť"><FontAwesomeIcon icon={faArrowLeft} /></button> Nový projekt</div>
        <div className="row">{busy && <span className="dim">Vytváram…</span>}<ModeSwitch /></div>
      </div>
      {err && <div className="error">{err}</div>}
      <div className="gallery">
        <div className="gallery-head">
          <h1>Z čoho začneš? <Help>Prázdny projekt je naozaj prázdny: epizódu, titulky, médiá aj všetko ostatné si pridáš sám. Šablóna je hotová sada stôp pre úsek epizódy a dá sa potom celá prerobiť.</Help></h1>
        </div>
        <div className="gallery-grid">
          <button type="button" className="template blank" onClick={() => (given ? setBlankGiven(given, create, setErr, setBusy) : pick(BLANK))}>
            <div className="template-thumb"><FontAwesomeIcon icon={faPlus} /></div>
            <div className="template-name">Prázdny projekt</div>
            <div className="template-hint">{given ? 'Len zvuk vybraného úseku, nič iné' : 'Nič v ňom nie je: žiadna epizóda, žiadne stopy'}</div>
          </button>
          {PRESETS.map((t) => <TemplateCard key={t.id} id={t.id} name={t.name} hint={t.hint} doc={sampleDoc(t.id)} frame={70} onPick={() => pick(t.id)} />)}
        </div>
      </div>
    </div>
  );
}

/** Blank, but the part of an episode came with the link from Prepisovňa: the project gets that audio and nothing else. */
async function setBlankGiven(given: Given, create: (id: string, src?: Picked) => Promise<void>, setErr: (e: string) => void, setBusy: (b: boolean) => void) {
  if (given.from == null || given.to == null) return create(BLANK);
  setBusy(true);
  try {
    const data = await loadTranscript(given.episode);
    await create(BLANK, { episode: { id: data.episode.id, title: data.episode.title, show: data.episode.show }, source: { from: Math.max(0, Math.round(given.from)), to: Math.round(given.to) }, data });
  } catch (e) { setErr((e as Error).message); setBusy(false); }
}

// ---------------------------------------------------------------- which episode, which part of it

export interface Picked { episode: Episode; source: { from: number; to: number }; data: TranscriptData }

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Full screen: find an episode that has a transcript, then click the sentence the clip starts at and the one it ends at. */
export function SourcePicker({ title, ok, busy, error, init, onCancel, onDone }: {
  title: string; ok: string; busy?: boolean; error?: string; init?: { episode: string; from?: number; to?: number }; onCancel: () => void; onDone: (p: Picked) => void;
}) {
  const [episodes, setEpisodes] = useState<ArchiveRow[] | null>(null);
  const [q, setQ] = useState('');
  const [episodeId, setEpisodeId] = useState(init?.episode ?? '');
  const [data, setData] = useState<TranscriptData | null>(null);
  const [range, setRange] = useState<{ from: number; to: number } | null>(init?.from != null && init.to != null && init.to > init.from ? { from: init.from, to: init.to } : null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (episodeId) return;
    api<{ episodes?: ArchiveRow[] }>('/api/transcribe').then((o) => setEpisodes((o.episodes ?? []).filter((e) => e.transcript?.status === 'done')), (e: Error) => setErr(e.message));
  }, [episodeId]);
  useEffect(() => {
    if (!episodeId) return;
    setData(null);
    loadTranscript(episodeId).then(setData, (e: Error) => setErr(e.message));
  }, [episodeId]);

  const found = useMemo(() => {
    const words = norm(q).split(/\s+/).filter(Boolean);
    return (episodes ?? []).filter((e) => words.every((w) => norm(`${e.title} ${e.show ?? ''}`).includes(w))).slice(0, 80);
  }, [episodes, q]);

  const len = range ? range.to - range.from : 0;
  const tooLong = len > MAX_MS;
  // first click = where it starts, second = where it ends, a third starts over
  const [ended, setEnded] = useState(!!range);
  const pick = (s: { startMs: number; endMs: number }) => {
    if (!range || ended || s.startMs < range.from) { setRange({ from: s.startMs, to: s.endMs }); setEnded(false); }
    else { setRange({ from: range.from, to: s.endMs }); setEnded(true); }
  };
  // arriving with a part already chosen: show it
  useEffect(() => { if (data) document.querySelector('.sentence.on')?.scrollIntoView({ block: 'center' }); }, [data]);

  const done = () => {
    if (!data || !range) return;
    onDone({ episode: { id: data.episode.id, title: data.episode.title, show: data.episode.show }, source: { from: Math.max(0, Math.round(range.from)), to: Math.round(range.to) }, data });
  };

  return (
    <div className="page picker">
      <div className="bar">
        <div className="bar-title"><button className="icon-btn" onClick={onCancel} title="Späť"><FontAwesomeIcon icon={faArrowLeft} /></button> {title}</div>
        <div className="row">
          {range && <span className={tooLong ? 'bad' : 'dim'}>{clock(range.from)} – {clock(range.to)} · {Math.round(len / 1000)} s{tooLong ? ' (najviac 120 s)' : ''}</span>}
          <button className="btn-primary" disabled={!data || !range || tooLong || len < 1000 || busy} onClick={done}>{ok}</button>
        </div>
      </div>
      {(err || error) && <div className="error">{err || error}</div>}
      <div className="picker-body">
        {!episodeId ? (
          <>
            <label className="search"><FontAwesomeIcon icon={faMagnifyingGlass} /><input autoFocus placeholder="Hľadať epizódu s hotovým prepisom…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
            <div className="list">
              {!episodes && <div className="dim pad">Načítavam archív…</div>}
              {episodes && !found.length && <div className="dim pad">Nič sa nenašlo. Úsek sa dá vybrať len z epizódy, ktorá už má prepis.</div>}
              {found.map((e) => (
                <button key={e.id} className="list-row" onClick={() => setEpisodeId(e.id)}>
                  <span className="grow"><b>{e.title}</b><span className="dim small"> {e.show ?? ''}</span></span>
                  <span className="dim small">{e.date ? new Date(e.date).toLocaleDateString('sk-SK') : ''} · {clock(e.durationSec * 1000)}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="row between">
              <div><b>{data?.episode.title ?? `Epizóda ${episodeId}`}</b> <span className="dim small">{data?.episode.show ?? ''}</span></div>
              <button className="btn" onClick={() => { setEpisodeId(''); setData(null); setRange(null); }}>Iná epizóda</button>
            </div>
            <div className="dim small">Klikni na prvú a poslednú vetu. <Help>Klikni na vetu, kde má klip začať, potom na vetu, kde má skončiť. Najviac 2 minúty.</Help></div>
            <div className="list sentences">
              {!data && <div className="dim pad">Načítavam prepis…</div>}
              {data && !data.sentences.length && <div className="dim pad">Táto epizóda ešte nemá prepis.</div>}
              {data?.sentences.map((s) => (
                <button key={s.idx} className={!!range && s.endMs > range.from && s.startMs < range.to ? 'sentence on' : 'sentence'} onClick={() => pick(s)}>
                  <span className="time">{clock(s.startMs)}</span>
                  <span>{s.speaker && <b className="dim">{data.speakerNames[s.speaker] ?? s.speaker}: </b>}{s.text}</span>
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
