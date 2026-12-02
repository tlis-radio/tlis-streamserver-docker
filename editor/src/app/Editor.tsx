// The editor of one project, laid out like a video editor:
//   top     project name, saving, export (a dialog with the settings and the project's recent exports)
//   left    what you can put in: media, elements, text, captions, transitions, effects and filters, project
//   middle  the player: the same component the renderer uses. Click a thing in it to pick it, drag its frame to
//           move it, drag a corner to resize it. Optionally under an Instagram overlay.
//   right   the settings of whatever is selected (an item, a track, a caption or the episode's audio); an item's
//           are in tabs: basics (with keyframes), animation, speed (video and sound), colour
//   bottom  tools and the timeline: one row per track, any number of items on each
// Every change is saved to the curator a moment later; nothing here ever touches the transcript.
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowDown, faArrowLeft, faArrowRotateLeft, faArrowRotateRight, faArrowUp, faArrowUpFromBracket, faBookmark, faClosedCaptioning, faCopy, faCropSimple, faCubes,
  faDownload, faEye, faEyeSlash, faFileExport, faFileImport, faFilm, faFont, faGear, faMagnet, faMagnifyingGlassMinus, faMagnifyingGlassPlus, faMobileScreen, faMusic, faObjectGroup, faPause,
  faPhotoFilm, faPlay, faPlus, faRightLeft, faScissors, faTrash, faTrashCan, faVideo, faWandMagicSparkles, faDrum,
} from '@fortawesome/free-solid-svg-icons';
import {
  AUDIO0, EP_ASSET, FPS, HEIGHT, ITEM_LABEL, MAX_MS, MIN_MS, WIDTH, addFx, boxOf, captionsFromCues, captionsFromSentences, captionsTrack, durationFrames, durationMs, findItem, isFree, mapItem, mapTrack,
  merged, migrate, moved, newItem, newTrack, parseSrt, propsAt, resized, scaled, sorted, speakerOrder, split, splitItem, spread, toSrt, tokenize, uid, withSource, withText,
  type Caption, type ClipDoc, type Ease, type Item, type ItemType, type Key, type Props, type Track,
} from '../doc';
import { Clip } from '../remotion/Clip';
import { ON_DARK, speakerColor } from '../remotion/parts';
import { ApiError, api, authFetch, clock, downloadRender, fileName, loadAudio, loadTranscript, saveBlob, type CmsFile, type LibTrack, type Me, type Project, type RenderJob } from './api';
import { SourcePicker, type Picked } from './App';
import { Clipper, type ClipSource } from './Clipper';
import { dragStart, type Drag } from './drag';
import { ExportDialog } from './Export';
import { ANIMATABLE, ITEM_ICON, fieldsOf, placeFields, type Field, type Kind } from './fields';
import { InstaOverlay } from './Insta';
import { ColorPanel, EffectsTab, FxStack, SpeedPanel, TextTab, TransitionsTab } from './Panels';
import { StageEdit } from './Stage';
import { Timeline, itemLabel, moveToTrack, pruned, trackIcon, trackName, type Range, type Sel, type Where } from './Timeline';
import { Chip, Color, Help, ModeSwitch, Num, Section, Seg, Select, Slider, Switch, confirmBox } from './ui';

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

/** Beats in the episode's audio (ms): where it suddenly gets louder than around it. For catching cuts on. */
function beatsOf(peaks: number[]): number[] {
  const out: number[] = [];
  let last = -99;
  for (let i = 1; i < peaks.length - 1; i++) {
    let avg = 0, n = 0;
    for (let j = Math.max(0, i - 25); j < Math.min(peaks.length, i + 5); j++) { avg += peaks[j]; n++; }
    avg /= n || 1;
    if (peaks[i] > 0.3 && peaks[i] > avg * 1.45 && peaks[i] >= peaks[i - 1] && peaks[i] >= peaks[i + 1] && i - last >= 12) { out.push(i * 20); last = i; }
  }
  return out;
}

// ---------- media ----------
// Everything a clip can use comes from two places: the curator's library (the whole of it: songs, jingles,
// recordings, and the pictures and videos kept there for clips) and the files of the CMS. An item remembers its
// file as 'lib:<track id>' or 'cms:<file id>'.

export interface Asset { id: string; name: string; kind: 'image' | 'video' | 'audio'; url: string; thumb?: string; sub: string; sec?: number; w?: number; h?: number }

const hms = (sec: number) => (sec >= 3600 ? `${Math.floor(sec / 3600)}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}:${String(Math.floor(sec) % 60).padStart(2, '0')}` : `${Math.floor(sec / 60)}:${String(Math.floor(sec) % 60).padStart(2, '0')}`);
const LIB_KIND: Record<LibTrack['kind'], string> = { song: 'skladba', jingle: 'jingle', recording: 'nahrávka', image: 'obrázok', video: 'video' };

export const fromLibrary = (t: LibTrack): Asset => ({
  id: `lib:${t.id}`, name: t.artist ? `${t.artist} – ${t.title}` : t.title, kind: t.kind === 'image' || t.kind === 'video' ? t.kind : 'audio', url: t.previewUrl,
  thumb: t.kind === 'image' ? t.previewUrl : undefined, sec: t.durationSec || undefined,
  sub: [LIB_KIND[t.kind], t.durationSec ? hms(t.durationSec) : '', t.folder].filter(Boolean).join(' · '),
});

function fromCms(x: CmsFile, cms: string): Asset | null {
  const type = x.type ?? '';
  const kind = type.startsWith('image/') ? 'image' : type.startsWith('video/') ? 'video' : type.startsWith('audio/') ? 'audio' : null;
  if (!kind || type === 'image/svg+xml') return null;
  const sec = x.duration ? x.duration / 1000 : undefined; // Directus keeps milliseconds
  return {
    id: `cms:${x.id}`, name: x.title || x.filename_download || x.id, kind, url: `${cms}/assets/${x.id}`, thumb: kind === 'image' ? `${cms}/assets/${x.id}?width=200&height=200&fit=cover&quality=70` : undefined,
    sec, w: x.width ?? undefined, h: x.height ?? undefined, sub: [kind === 'image' ? 'obrázok' : kind === 'video' ? 'video' : 'zvuk', sec ? hms(sec) : '', 'CMS'].filter(Boolean).join(' · '),
  };
}

/** How long a video or a sound is and how big a picture or a video is, read by the browser (when it is not known already). */
function measure(a: Asset): Promise<{ sec: number; w: number; h: number }> {
  return new Promise((resolve) => {
    const done = (sec: number, w: number, h: number) => resolve({ sec: a.sec ?? (Number.isFinite(sec) ? sec : 0), w: a.w ?? w, h: a.h ?? h });
    if (a.kind === 'audio' && a.sec) return done(a.sec, 0, 0);
    if (a.kind === 'image') { if (a.w && a.h) return done(0, a.w, a.h); const i = new Image(); i.onload = () => done(0, i.naturalWidth, i.naturalHeight); i.onerror = () => done(0, 0, 0); i.src = a.url; return; }
    const m = document.createElement(a.kind === 'video' ? 'video' : 'audio');
    m.preload = 'metadata';
    m.onloadedmetadata = () => done(m.duration, (m as HTMLVideoElement).videoWidth ?? 0, (m as HTMLVideoElement).videoHeight ?? 0);
    m.onerror = () => done(0, 0, 0);
    m.src = a.url;
  });
}

const num = (p: Props, k: string, d: number) => (typeof p[k] === 'number' ? (p[k] as number) : d);
const FRAME = 1000 / FPS;
const OFF_BY_DEFAULT = new Set(['italic', 'shadow', 'noFill']);

/** A setting of an item at `local` ms: a keyframe there when the setting has keyframes, else the setting itself. */
function setKeyed(i: Item, key: string, val: string | number | boolean, local: number): Item {
  const keys = i.kf?.[key];
  if (keys?.length && typeof val === 'number') {
    const at = Math.round(Math.min(Math.max(0, local), i.end - i.start));
    const old = keys.find((x) => Math.abs(x[0] - at) < FRAME / 2);
    const next: Key[] = [...keys.filter((x) => x !== old), [old ? old[0] : at, val, old?.[2]] as Key].sort((a, b) => a[0] - b[0]);
    return { ...i, kf: { ...i.kf, [key]: next } };
  }
  return { ...i, p: { ...i.p, [key]: val } };
}

// ---------- the screen ----------

export function Editor({ id, me, onBack, onOpen }: { id: number; me: Me; onBack: () => void; onOpen?: (id: number) => void }) {
  const [project, setProject] = useState<Project | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<Project>(`/api/clips/${id}`).then((p) => setProject({ ...p, doc: migrate(p.doc) }), (e: Error) => setErr(e.message)); }, [id]);
  if (err) return <div className="center"><div className="notice"><b>Projekt sa nepodarilo otvoriť</b><span>{err}</span><button className="btn" onClick={onBack}>Späť na projekty</button></div></div>;
  if (!project) return <div className="center dim">Otváram projekt…</div>;
  return <Loaded project={project} me={me} onBack={onBack} onOpen={onOpen} />;
}

type Tab = 'media' | 'elements' | 'text' | 'captions' | 'transitions' | 'effects' | 'project';
type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

/** Items and captions that are new or different in `b`, so the timeline can show what someone else just did. */
function changedIds(a: ClipDoc, b: ClipDoc): string[] {
  const before = new Map<string, unknown>();
  for (const t of a.tracks) for (const i of t.items) before.set(i.id, i);
  for (const c of a.captions) before.set(c.id, c);
  const out: string[] = [];
  const see = (id: string, x: unknown) => { const o = before.get(id); if (o !== x && JSON.stringify(o) !== JSON.stringify(x)) out.push(id); };
  for (const t of b.tracks) for (const i of t.items) see(i.id, i);
  for (const c of b.captions) see(c.id, c);
  return out;
}
const TABS: { id: Tab; label: string; icon: typeof faFilm }[] = [
  { id: 'media', label: 'Médiá', icon: faPhotoFilm }, { id: 'elements', label: 'Prvky', icon: faCubes }, { id: 'text', label: 'Text', icon: faFont },
  { id: 'captions', label: 'Titulky', icon: faClosedCaptioning }, { id: 'transitions', label: 'Prechody', icon: faRightLeft }, { id: 'effects', label: 'Efekty', icon: faWandMagicSparkles },
  { id: 'project', label: 'Projekt', icon: faGear },
];
const ELEMENTS: ItemType[] = ['background', 'visualizer', 'header', 'progress', 'shape'];
/** these run for the whole clip unless told otherwise; the others get a length when they are added */
const WHOLE: ItemType[] = ['background', 'visualizer', 'header', 'progress'];
const KEYS: [string, string][] = [
  ['Medzerník', 'prehrať / stop'], ['← →', 'o snímku, so Shift o sekundu'], ['Ctrl B', 'rozdeliť'], ['Delete', 'zmazať vybrané'], ['Shift Delete', 'zmazať a posunúť ďalšie'],
  ['Ctrl C / V', 'kopírovať / vložiť'], ['Ctrl A', 'vybrať všetky prvky'], ['Ctrl / Shift klik', 'vybrať viac prvkov'], ['Ctrl Z / Y', 'späť / znova'],
  ['M', 'značka'], ['I / O', 'začiatok / koniec úseku, Alt X zruší'], ['N', 'magnet'], ['Ctrl koliesko', 'priblížiť časovú os'], ['Alt pri ťahaní', 'bez prichytávania'],
];

type InspTab = 'base' | 'anim' | 'speed' | 'color';

export function Loaded({ project, me, onBack, onOpen }: { project: Project; me: Me; onBack: () => void; onOpen?: (id: number) => void }) {
  const { doc, commit, live, mark, undo, redo, canUndo, canRedo } = useDoc(project.doc);
  const [name, setName] = useState(project.name);
  const [sel, setSel] = useState<Sel>(null);
  const [multi, setMulti] = useState<string[]>([]);
  const [tab, setTab] = useState<Tab>(project.doc.tracks.length ? 'captions' : 'elements');
  const [insp, setInsp] = useState<InspTab>('base');
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioErr, setAudioErr] = useState('');
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [pps, setPps] = useState(70);
  const [insta, setInsta] = useState(false);
  const [zone, setZone] = useState(false);
  const [note, setNote] = useState('');
  const [picking, setPicking] = useState(false);
  const [magnet, setMagnet] = useState(true);
  const [showBeats, setShowBeats] = useState(false);
  const [range, setRange] = useState<Range>(null);
  const [exporting, setExporting] = useState(false);
  const [clipper, setClipper] = useState<{ src: ClipSource; room: number; init?: { from: number; len: number }; onPick: (from: number, len: number) => void } | null>(null);
  const player = useRef<PlayerRef>(null);
  const clipboard = useRef<Item[]>([]);

  const dur = durationMs(doc);
  const frames = durationFrames(doc);
  const ms = (frame / FPS) * 1000;
  const caps = useMemo(() => sorted(doc.captions), [doc.captions]);
  const selCap = sel?.kind === 'caption' ? caps.find((c) => c.id === sel.id) ?? null : null;
  const selHit = sel?.kind === 'item' ? findItem(doc, sel.id) : null;
  const selItem = selHit?.item ?? null;
  const selTrack = sel?.kind === 'track' ? doc.tracks.find((t) => t.id === sel.id) ?? null : null;
  const capTrack = doc.tracks.find((t) => t.kind === 'captions') ?? null;
  const current = caps.find((c) => ms >= c.start && ms < c.end) ?? null;
  const say = useCallback((text: string) => { setNote(text); setTimeout(() => setNote((n) => (n === text ? '' : n)), 4500); }, []);
  /** the items picked: the group, or the selected one */
  const picked = useMemo(() => (multi.length ? multi : selItem ? [selItem.id] : []).map((id) => findItem(doc, id)?.item).filter((x): x is Item => !!x), [multi, selItem, doc]);
  const audio = doc.audio ?? AUDIO0;

  // ---- audio: the part of the episode this clip is made of (none in a project without an episode)
  const episodeId = doc.episode?.id ?? null;
  const { from, to } = doc.source;
  const denoise = audio.denoise;
  useEffect(() => {
    let alive = true;
    let url: string | null = null;
    setAudioUrl(null); setPeaks(null); setAudioErr('');
    if (!episodeId) return;
    loadAudio(episodeId, from, to, () => alive, denoise).then((u) => {
      if (!alive || !u) return;
      url = u; setAudioUrl(u);
      peaksOf(u).then((p) => { if (alive) setPeaks(p); }, () => {});
    }, (e: Error) => { if (alive) setAudioErr(e.message); });
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [episodeId, from, to, denoise]);
  const beats = useMemo(() => (showBeats && peaks ? beatsOf(peaks) : null), [showBeats, peaks]);

  // ---- media: the curator's library and the CMS's files
  const cms = (me.cmsUrl ?? 'https://cms.tlis.sk').replace(/\/$/, '');
  const [library, setLibrary] = useState<Asset[]>([]);
  const [libErr, setLibErr] = useState('');
  const [uploading, setUploading] = useState(0);
  const loadLibrary = useCallback(() => api<LibTrack[]>('/api/tracks?all=1').then((t) => { setLibrary(t.map(fromLibrary)); setLibErr(''); }, (e: Error) => setLibErr(e.message)), []);
  useEffect(() => { loadLibrary(); }, [loadLibrary]);
  const [src, setSrc] = useState<'lib' | 'cms'>('lib');
  const [mKind, setMKind] = useState<'all' | Asset['kind']>('all');
  const [mq, setMq] = useState('');
  const [cmsFiles, setCmsFiles] = useState<Asset[] | null>(null);
  const [cmsErr, setCmsErr] = useState('');
  useEffect(() => {
    if (src !== 'cms' || tab !== 'media') return;
    let alive = true;
    const t = setTimeout(() => {
      const q = new URLSearchParams({ limit: '90', sort: '-uploaded_on', fields: 'id,title,filename_download,type,filesize,duration,width,height' });
      q.set('filter', JSON.stringify({ type: { _starts_with: mKind === 'all' ? '' : `${mKind}/` } }));
      if (mKind === 'all') q.set('filter', JSON.stringify({ _or: [{ type: { _starts_with: 'image/' } }, { type: { _starts_with: 'video/' } }, { type: { _starts_with: 'audio/' } }] }));
      if (mq.trim()) q.set('search', mq.trim());
      api<{ data: CmsFile[] }>(`/api/cms/files?${q}`).then((r) => { if (alive) { setCmsFiles(r.data.map((x) => fromCms(x, cms)).filter((x): x is Asset => !!x)); setCmsErr(''); } }, (e: Error) => { if (alive) setCmsErr(e.message); });
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [src, tab, mKind, mq, cms]);
  const shownMedia = useMemo(() => {
    if (src === 'cms') return cmsFiles ?? [];
    const words = mq.toLowerCase().split(/\s+/).filter(Boolean);
    return library.filter((a) => (mKind === 'all' || a.kind === mKind) && words.every((w) => `${a.name} ${a.sub}`.toLowerCase().includes(w)));
  }, [src, cmsFiles, library, mKind, mq]);
  /** where each file used by this project can be loaded from right now */
  // sounds that are parts of an episode (ep:<episode>:<from>-<to>): the server cuts each one exactly, like the clip's own audio
  const [epUrls, setEpUrls] = useState<Record<string, string>>({});
  const epIds = useMemo(() => [...new Set(doc.tracks.flatMap((t) => t.items.map((i) => (typeof i.p.asset === 'string' ? i.p.asset : '')).filter((id) => EP_ASSET.test(id))))].sort().join('|'), [doc.tracks]);
  useEffect(() => {
    let alive = true;
    for (const id of epIds ? epIds.split('|') : []) {
      if (epUrls[id]) continue;
      const m = EP_ASSET.exec(id)!;
      loadAudio(m[1], Number(m[2]), Number(m[3]), () => alive).then((u) => { if (u && alive) setEpUrls((s) => ({ ...s, [id]: u })); }, (e: Error) => say(e.message));
    }
    return () => { alive = false; };
  }, [epIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const assetUrls = useMemo(() => {
    const lib = new Map(library.map((a) => [a.id, a.url]));
    const out: Record<string, string> = {};
    for (const t of doc.tracks) for (const i of t.items) {
      const id = typeof i.p.asset === 'string' ? i.p.asset : '';
      if (id.startsWith('cms:')) out[id] = `${cms}/assets/${id.slice(4)}`;
      else if (lib.has(id)) out[id] = lib.get(id)!;
      else if (epUrls[id]) out[id] = epUrls[id];
    }
    return out;
  }, [library, doc.tracks, cms, epUrls]);
  /** A new file goes into the curator's library (folder Strih), where everyone finds it again. */
  const upload = async (files: FileList | null) => {
    for (const f of Array.from(files ?? [])) {
      setUploading((n) => n + 1);
      try {
        const r = await authFetch(`/api/tracks?kind=recording&folder=Strih&name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f, headers: { 'Content-Type': f.type || 'application/octet-stream' } });
        const j = await r.json() as LibTrack & { error?: string };
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        setLibrary((list) => [fromLibrary(j), ...list]);
        setSrc('lib');
      } catch (e) { say(`${f.name}: ${(e as Error).message}`); } finally { setUploading((n) => n - 1); }
    }
  };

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
  // the preview plays a light 720p copy of each library video (made by the editor server); the export keeps the originals
  const previewAssets = useMemo(() => {
    const videos = new Set(library.filter((a) => a.kind === 'video').map((a) => a.id));
    const out = { ...assetUrls };
    for (const [id, u] of Object.entries(out)) if (videos.has(id) && u.startsWith('/api/tracks/')) out[id] = `/editor/proxy?u=${encodeURIComponent(u)}`;
    return out;
  }, [assetUrls, library]);
  const inputProps = useMemo(() => ({ doc, audioUrl, assets: previewAssets }), [doc, audioUrl, previewAssets]);

  // ---- the preview's size, for what is drawn over it in video pixels
  const stage = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.3);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / WIDTH));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---- saving, and live: the project as someone else (an agent, a colleague) changes it
  // `saved.at` is the version on the server this editor's doc was last in step with. A save says it (base); the
  // server refuses it when the project changed in between, and then the person chooses whose version stays.
  const [save, setSave] = useState<SaveState>('saved');
  const saved = useRef({ doc: project.doc, name: project.name, at: project.updatedAt });
  const latest = useRef({ doc, name });
  latest.current = { doc, name };
  const saving = useRef(false);
  /** someone else's newer version, while ours has changes not saved yet */
  const [theirs, setTheirs] = useState<Project | null>(null);
  const [changed, setChanged] = useState<string[]>([]);
  const clean = () => latest.current.doc === saved.current.doc && latest.current.name === saved.current.name;
  const take = useCallback((p: Project) => {
    const next = migrate(p.doc);
    setChanged(changedIds(latest.current.doc, next));
    setTimeout(() => setChanged([]), 1800);
    saved.current = { doc: next, name: p.name, at: p.updatedAt };
    commit(() => next); // its own undo step: Ctrl Z takes the change back
    setName(p.name);
    setTheirs(null);
    setSave('saved');
    say(`Zmenil ${p.updatedByName ?? 'niekto iný'}${p.updatedByAgent ? ' (agent)' : ''}`);
  }, [commit, say]);
  const flush = useCallback(async () => {
    const now = latest.current;
    if ((now.doc === saved.current.doc && now.name === saved.current.name) || saving.current) return;
    saving.current = true;
    setSave('saving');
    try {
      const r = await api<{ updatedAt: number }>(`/api/clips/${project.id}`, { method: 'PUT', json: { name: now.name.trim() || 'Projekt', doc: now.doc, base: saved.current.at } });
      saved.current = { ...now, at: r.updatedAt };
      setSave(latest.current.doc === now.doc && latest.current.name === now.name ? 'saved' : 'dirty');
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setSave('conflict');
        api<Project>(`/api/clips/${project.id}`).then(setTheirs, () => {});
      } else setSave('error');
    } finally { saving.current = false; }
  }, [project.id]);
  useEffect(() => {
    if (doc === saved.current.doc && name === saved.current.name) return;
    if (theirs) return; // nothing is saved until the person chooses
    setSave('dirty');
    const t = setTimeout(flush, 1000);
    return () => clearTimeout(t);
  }, [doc, name, flush, theirs]);
  // every 1.5 s: is there a newer version? Taken at once when nothing here waits to be saved.
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (saving.current || document.hidden) return;
      try {
        const p = await api<Project | undefined>(`/api/clips/${project.id}?since=${saved.current.at}`);
        if (!alive || !p || p.updatedAt <= saved.current.at || saving.current) return;
        if (clean()) take(p); else { setTheirs(p); setSave('conflict'); }
      } catch { /* offline for a moment: the next tick tries again */ }
    };
    const t = setInterval(tick, 1500);
    return () => { alive = false; clearInterval(t); };
  }, [project.id, take]);
  /** keep this editor's changes: they are saved over the other version */
  const keepMine = () => { if (!theirs) return; saved.current = { ...saved.current, at: theirs.updatedAt }; setTheirs(null); setSave('dirty'); setTimeout(flush); };
  const back = async () => { if (!theirs) await flush(); onBack(); };
  /** a copy of this project (saved first), which then opens */
  const duplicateProject = async () => {
    if (!theirs) await flush();
    try {
      const p = await api<Project>('/api/clips', { method: 'POST', json: { duplicate: project.id } });
      if (onOpen) onOpen(p.id); else say(`Kópia „${p.name}“ je v projektoch.`);
    } catch (e) { say((e as Error).message); }
  };

  // ---- captions
  const patch = useCallback((cid: string, fn: (c: Caption) => Caption, how: 'commit' | 'live' = 'commit') =>
    (how === 'commit' ? commit : live)((d) => ({ ...d, captions: d.captions.map((c) => (c.id === cid ? fn(c) : c)) })), [commit, live]);
  const addCaption = useCallback((t: number) => {
    commit((d) => {
      const list = sorted(d.captions);
      if (list.some((c) => t >= c.start && t < c.end)) return d;
      const next = list.find((c) => c.start > t);
      const end = Math.min(t + 1500, next ? next.start : durationMs(d));
      if (end - t < MIN_MS) return d;
      const prev = [...list].reverse().find((c) => c.end <= t);
      const c: Caption = { id: uid(), start: Math.round(t), end: Math.round(end), text: 'Nový titulok', speaker: prev?.speaker ?? null, words: spread(['Nový', 'titulok'], t, end) };
      setTimeout(() => setSel({ kind: 'caption', id: c.id }));
      // captions need a track to be seen on
      return { ...d, captions: [...d.captions, c], tracks: d.tracks.some((x) => x.kind === 'captions') ? d.tracks : [...d.tracks, captionsTrack()] };
    });
  }, [commit]);
  const mergeNext = () => {
    if (!selCap) return;
    const next = caps[caps.indexOf(selCap) + 1];
    if (!next) return;
    commit((d) => ({ ...d, captions: d.captions.flatMap((x) => (x.id === selCap.id ? [merged(selCap, next)] : x.id === next.id ? [] : [x])) }));
  };

  // ---- items and tracks
  const setItem = useCallback((iid: string, fn: (i: Item) => Item, how: 'commit' | 'live' = 'commit') => (how === 'commit' ? commit : live)((d) => mapItem(d, iid, fn)), [commit, live]);
  const setTrack = useCallback((tid: string, fn: (t: Track) => Track, how: 'commit' | 'live' = 'commit') => (how === 'commit' ? commit : live)((d) => mapTrack(d, tid, fn)), [commit, live]);
  /** the same change to every picked item, one undo step */
  const applyPicked = useCallback((fn: (i: Item) => Item) => {
    const ids = picked.map((i) => i.id);
    if (!ids.length) return;
    commit((d) => ids.reduce((acc, id) => mapItem(acc, id, fn), d));
  }, [picked, commit]);
  const selSel = (s: Sel) => { setSel(s); if (s?.kind !== 'item') setMulti([]); };

  /** Puts a new item on the timeline at the playhead: on the selected layer when it has room there, else on the
   *  topmost layer that has room for it. A new layer is made only when no layer has. An effect goes on top of
   *  everything (it changes what is under it). */
  const place = (type: ItemType, p: Props, lenMs: number | null) => {
    const it = newItem(type, 0, dur, p);
    commit((d) => {
      const total = durationMs(d);
      const at = Math.min(Math.round(ms), Math.max(0, total - MIN_MS));
      const want = sel?.kind === 'track' ? sel.id : sel?.kind === 'item' ? findItem(d, sel.id)?.track.id : null;
      const need = lenMs == null ? total - at : Math.min(lenMs, total - at);
      const chosen = d.tracks.find((x) => x.id === want && x.kind === 'items');
      const topT = d.tracks[d.tracks.length - 1];
      // a background belongs under everything, so it never lands on whatever layer happens to be free
      const t = type === 'effect' ? (topT?.kind === 'items' && isFree(topT, at, at + Math.max(MIN_MS * 2, need)) ? topT : undefined)
        : chosen && isFree(chosen, at, at + MIN_MS * 2) ? chosen
          : type === 'background' ? undefined : [...d.tracks].reverse().find((x) => x.kind === 'items' && isFree(x, at, at + Math.max(MIN_MS * 2, need)));
      if (t && isFree(t, at, at + MIN_MS * 2)) {
        const next = sorted(t.items).find((i) => i.start > at);
        it.start = at; it.end = Math.min(next ? next.start : total, lenMs == null ? total : at + lenMs);
        return mapTrack(d, t.id, (x) => ({ ...x, items: [...x.items, it] }));
      }
      // a new track: a thing that runs the whole clip starts at 0, anything with a length starts at the playhead
      it.start = lenMs == null ? 0 : at; it.end = lenMs == null ? total : Math.min(total, at + lenMs);
      const track = newTrack(trackName(d), [it]);
      return { ...d, tracks: type === 'background' ? [track, ...d.tracks] : [...d.tracks, track] };
    });
    selSel({ kind: 'item', id: it.id });
  };
  const addElement = (type: ItemType) => place(type, {}, WHOLE.includes(type) ? null : 4000);
  /** Puts a new item exactly where it was dropped on the timeline: on that layer, or on a new layer made there. */
  const putAt = (type: ItemType, p: Props, w: Where) => {
    const it = newItem(type, w.start, Math.max(w.start + MIN_MS, w.end), p);
    commit((d) => {
      const t = w.track ? d.tracks.find((x) => x.id === w.track) : undefined;
      if (t && t.kind === 'items' && isFree(t, it.start, it.end)) return mapTrack(d, t.id, (x) => ({ ...x, items: [...x.items, it] }));
      const tracks = [...d.tracks];
      tracks.splice(Math.min(Math.max(0, w.index ?? tracks.length), tracks.length), 0, newTrack(trackName(d), [it]));
      return { ...d, tracks };
    });
    selSel({ kind: 'item', id: it.id });
  };
  /** A file from the media list: at the playhead (a click), or where it was dropped (`at`). */
  const addAsset = async (a: Asset, at?: Where) => {
    const m = await measure(a);
    if (a.kind === 'audio' || a.kind === 'video') {
      // first which part of it: a long recording is rarely wanted from its very start
      const room = at ? Math.max(MIN_MS, at.room) : Math.max(MIN_MS, dur - Math.min(Math.round(ms), dur - MIN_MS));
      const type = a.kind;
      return setClipper({
        src: { name: a.name, kind: a.kind, url: a.url, sec: m.sec || a.sec }, room,
        onPick: (f, len) => {
          setClipper(null);
          const p = { asset: a.id, name: a.name, from: Math.round(f * 1000) / 1000 };
          if (at) putAt(type, p, { ...at, end: at.start + Math.min(len, room) }); else place(type, p, len);
        },
      });
    }
    // a picture comes in at its own shape, 720 px wide at most
    const w = Math.min(720, m.w || 720);
    const p = { asset: a.id, name: a.name, w, h: m.w ? Math.round((w * m.h) / m.w) : 720 };
    if (at) putAt('image', p, at); else place('image', p, 5000);
  };
  const dropNew = (d: Drag, w: Where) => {
    if (d.kind === 'asset') addAsset(d.asset, w);
    else if (d.kind === 'new') putAt(d.type, d.p, w);
    else if (d.kind === 'fx') putAt('effect', { style: d.t }, w);
  };
  /** A transition, loop, effect or filter dropped on an item: onto its stack (a filter: its colour). */
  const dropFx = (d: Drag, iid: string) => {
    if (d.kind === 'filter') { setItem(iid, (i) => ({ ...i, p: { ...i.p, filter: d.id, fAmount: num(i.p, 'fAmount', 1) } })); setInsp('color'); }
    else if (d.kind === 'fx') { setItem(iid, (i) => addFx(i, d.fx, d.t)); setInsp('anim'); }
    setMulti([]); setSel({ kind: 'item', id: iid });
  };
  /** The part of its file a video or a sound plays, chosen again in the same window. */
  const rePick = () => {
    if (!selItem || !selHit || (selItem.type !== 'video' && selItem.type !== 'audio')) return;
    const url = assetUrls[String(selItem.p.asset ?? '')];
    if (!url) return say('Súbor tohto prvku sa nenašiel v knižnici ani v CMS.');
    const speed = num(selItem.p, 'speed', 1);
    const next = sorted(selHit.track.items).find((i) => i.start >= selItem.end - 1 && i.id !== selItem.id);
    const room = ((next ? next.start : dur) - selItem.start) * speed;
    const id = selItem.id, type = selItem.type;
    setClipper({
      src: { name: String(selItem.p.name ?? ITEM_LABEL[type]), kind: type, url }, room, init: { from: num(selItem.p, 'from', 0), len: (selItem.end - selItem.start) * speed },
      onPick: (f, len) => { setClipper(null); setItem(id, (i) => ({ ...i, end: i.start + Math.max(MIN_MS, Math.round(len / speed)), p: { ...i.p, from: Math.round(f * 1000) / 1000, seg0: 0, seg1: 1, segLen: Math.round(len / speed) } })); },
    });
  };
  const addCaptionsTrack = () => {
    if (capTrack) return say('Stopa titulkov už v projekte je.');
    const t = captionsTrack();
    commit((d) => ({ ...d, tracks: [...d.tracks, t] }));
    selSel({ kind: 'track', id: t.id });
  };
  const shift = (tid: string, by: number) => commit((d) => {
    const i = d.tracks.findIndex((t) => t.id === tid), j = i + by;
    if (i < 0 || j < 0 || j >= d.tracks.length) return d;
    const tracks = [...d.tracks];
    [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
    return { ...d, tracks };
  });

  /** Cuts what is under the playhead in two: the selected item or caption, else the caption being said. */
  const splitAt = () => {
    if (selItem) {
      const two = splitItem(selItem, ms);
      if (!two) return say('Postav prehrávaciu hlavu dovnútra vybraného prvku.');
      commit((d) => mapTrack(d, selHit!.track.id, (t) => ({ ...t, items: t.items.flatMap((i) => (i.id === selItem.id ? two : [i])) })));
      return selSel({ kind: 'item', id: two[1].id });
    }
    const c = selCap && ms > selCap.start && ms < selCap.end ? selCap : current;
    if (!c) return say('Vyber prvok alebo titulok pod prehrávacou hlavou.');
    const two = split(c, ms);
    if (!two) return say('Titulok s jedným slovom sa rozdeliť nedá.');
    commit((d) => ({ ...d, captions: d.captions.flatMap((x) => (x.id === c.id ? two : [x])) }));
    selSel({ kind: 'caption', id: two[1].id });
  };
  /** Sends the selected item to another layer ('new' = a layer of its own on top), keeping its time when there is room. */
  const sendTo = (to: string) => {
    if (!selItem || !selHit || to === selHit.track.id) return;
    if (to !== 'new' && !isFree(doc.tracks.find((t) => t.id === to)!, selItem.start, selItem.end)) return say('Na tej vrstve je v tom čase iný prvok.');
    commit((d) => {
      if (to !== 'new') return pruned(moveToTrack(d, selItem.id, to, selItem.start, selItem.end));
      const t = newTrack(trackName(d));
      return pruned(moveToTrack({ ...d, tracks: [...d.tracks, t] }, selItem.id, t.id, selItem.start, selItem.end));
    });
  };
  /** Copies of items put at `at` (the earliest of them there), each on its own layer when there is room, else on a new one. */
  const pasteItems = (list: Item[], at: number) => {
    if (!list.length) return;
    const t0 = Math.min(...list.map((i) => i.start));
    const copies = list.map((i) => ({ src: i, copy: { ...i, id: uid(), p: { ...i.p }, kf: i.kf ? JSON.parse(JSON.stringify(i.kf)) as Item['kf'] : undefined } }));
    commit((d) => {
      let out = d;
      const total = durationMs(d);
      for (const { src: s, copy } of copies) {
        const len = s.end - s.start, start = Math.min(Math.round(at + (s.start - t0)), Math.max(0, total - MIN_MS));
        copy.start = start; copy.end = Math.min(total, start + len);
        const home = findItem(out, s.id)?.track;
        if (home && isFree(home, copy.start, copy.end)) out = mapTrack(out, home.id, (x) => ({ ...x, items: [...x.items, copy] }));
        else out = { ...out, tracks: [...out.tracks, newTrack(trackName(out), [copy])] };
      }
      return out;
    });
    setMulti(copies.length > 1 ? copies.map((c) => c.copy.id) : []);
    setSel({ kind: 'item', id: copies[copies.length - 1].copy.id });
  };
  const duplicate = () => { if (picked.length) pasteItems(picked, Math.max(...picked.map((i) => i.end))); };
  const remove = useCallback((ripple = false) => {
    if (!sel || sel.kind === 'audio') return; // the episode's audio is taken off with its own button, not by Delete
    if (sel.kind === 'caption') commit((d) => ({ ...d, captions: d.captions.filter((x) => x.id !== sel.id) }));
    else if (sel.kind === 'track') commit((d) => ({ ...d, tracks: d.tracks.filter((t) => t.id !== sel.id) }));
    else {
      const ids = new Set(multi.length ? multi : [sel.id]);
      // items go, and their track with them when that was the last one on it; with ripple, what came after on the
      // same layer moves left into the gap
      commit((d) => ({
        ...d,
        tracks: d.tracks.map((t) => {
          if (!t.items.some((i) => ids.has(i.id))) return t;
          const gone = t.items.filter((i) => ids.has(i.id));
          const items = t.items.filter((i) => !ids.has(i.id)).map((i) => {
            if (!ripple) return i;
            const k = gone.filter((g) => g.end <= i.start + 1).reduce((n, g) => n + (g.end - g.start), 0);
            return k ? { ...i, start: i.start - k, end: i.end - k } : i;
          });
          return { ...t, items };
        }).filter((t, n) => t.kind === 'captions' || t.items.length || !d.tracks[n].items.some((i) => ids.has(i.id))),
      }));
      setMulti([]);
    }
    setSel(null);
  }, [sel, multi, commit]);

  // ---- placing things in the preview (an item's settings as they are at the playhead, keyframes included)
  const localOf = (i: Item) => Math.min(Math.max(0, ms - i.start), i.end - i.start);
  const selP = selItem ? propsAt(selItem, localOf(selItem)) : null;
  const target = selItem && selP && boxOf(selItem.type, selP) && ms >= selItem.start && ms <= selItem.end ? { kind: selItem.type as Kind, p: selP, id: selItem.id, track: false }
    : selTrack?.kind === 'captions' || (selCap && capTrack) ? { kind: 'captions' as Kind, p: (selTrack?.kind === 'captions' ? selTrack : capTrack!).p, id: (selTrack?.kind === 'captions' ? selTrack : capTrack!).id, track: true }
      : null;
  const setTarget = (fn: (p: Props) => Props) => {
    if (!target) return;
    if (target.track) return setTrack(target.id, (t) => ({ ...t, p: fn(t.p) }), 'live');
    live((d) => mapItem(d, target.id, (i) => {
      const local = localOf(i), cur = propsAt(i, local), next = fn(cur);
      let out = i;
      for (const k of Object.keys(next)) if (next[k] !== cur[k]) out = setKeyed(out, k, next[k], local);
      return out;
    }));
  };
  const startP = useRef<Props>({});
  const pickAt = (x: number, y: number) => {
    for (const t of [...doc.tracks].reverse()) {
      if (t.hidden) continue;
      const inside = (b: ReturnType<typeof boxOf>) => !!b && Math.abs(x - b.x) <= b.w / 2 && Math.abs(y - b.y) <= b.h / 2;
      if (t.kind === 'captions') { if (current && inside(boxOf('captions', t.p))) return selSel({ kind: 'caption', id: current.id }); continue; }
      const it = t.items.find((i) => ms >= i.start && ms <= i.end && inside(boxOf(i.type, propsAt(i, localOf(i)))));
      if (it) { setMulti([]); return setSel({ kind: 'item', id: it.id }); }
    }
    selSel(null);
  };

  // ---- keyframes of the selected item
  const inItem = !!selItem && ms >= selItem.start && ms <= selItem.end;
  const keyHere = (key: string) => !!selItem?.kf?.[key]?.some((x) => Math.abs(x[0] - (ms - selItem.start)) < FRAME / 2);
  const toggleKey = (key: string, def: number) => {
    if (!selItem || !inItem) return;
    const local = Math.round(ms - selItem.start);
    commit((d) => mapItem(d, selItem.id, (i) => {
      const keys = i.kf?.[key] ?? [];
      const v = num(propsAt(i, local), key, def);
      const here = keys.find((x) => Math.abs(x[0] - local) < FRAME / 2);
      if (!here) return { ...i, kf: { ...i.kf, [key]: [...keys, [local, v] as Key].sort((a, b) => a[0] - b[0]) } };
      const rest = keys.filter((x) => x !== here);
      if (rest.length) return { ...i, kf: { ...i.kf, [key]: rest } };
      const { [key]: _gone, ...kf } = i.kf ?? {};
      return { ...i, kf: Object.keys(kf).length ? kf : undefined, p: { ...i.p, [key]: v } };
    }));
  };
  const keysAtPlayhead = selItem && inItem ? Object.values(selItem.kf ?? {}).flat().filter((x) => Math.abs(x[0] - (ms - selItem.start)) < FRAME / 2) : [];
  const setEase = (e: Ease) => {
    if (!selItem) return;
    const local = ms - selItem.start;
    commit((d) => mapItem(d, selItem.id, (i) => ({ ...i, kf: Object.fromEntries(Object.entries(i.kf ?? {}).map(([k, keys]) => [k, keys.map((x) => (Math.abs(x[0] - local) < FRAME / 2 ? [x[0], x[1], e] as Key : x))])) })));
  };
  /** one setting of the selected item: a keyframe at the playhead when it has keyframes */
  const setProp = (key: string, val: string | number | boolean, how: 'commit' | 'live' = 'commit') => {
    if (!selItem) return;
    const id = selItem.id;
    (how === 'commit' ? commit : live)((d) => mapItem(d, id, (i) => setKeyed(i, key, val, ms - i.start)));
  };
  /** A new speed: a video or a sound gets longer or shorter by it, as far as its layer has room. */
  const setSpeed = (v: number) => {
    if (!selItem || !selHit) return;
    const old = num(selItem.p, 'speed', 1), len = selItem.end - selItem.start;
    const want = Math.round((len * old) / v);
    const next = sorted(selHit.track.items).find((i) => i.start >= selItem.end - 1 && i.id !== selItem.id);
    const max = (next ? next.start : dur) - selItem.start;
    const nl = Math.max(MIN_MS, Math.min(want, max));
    setItem(selItem.id, (i) => ({ ...i, end: i.start + nl, p: { ...i.p, speed: v, ...(typeof i.p.segLen === 'number' ? { segLen: Math.round((i.p.segLen * old) / v) } : {}) } }));
    if (want > max) say('Na vrstve nie je miesto, prvok sa skrátil.');
  };

  // ---- keys
  const addMarker = useCallback(() => commit((d) => ({ ...d, markers: [...(d.markers ?? []).filter((m) => Math.abs(m.ms - ms) > FRAME), { id: uid(), ms: Math.round(ms) }].sort((a, b) => a.ms - b.ms) })), [commit, ms]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
      const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (ctrl && k === 'z') { if (typing) return; e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (ctrl && k === 'y') { if (typing) return; e.preventDefault(); redo(); return; }
      if (typing || document.querySelector('.dialog-back, .overlay')) return;
      if (ctrl && k === 'a') { e.preventDefault(); const all = doc.tracks.flatMap((t) => (t.kind === 'items' && !t.hidden ? t.items.map((i) => i.id) : [])); setMulti(all); if (all.length) setSel({ kind: 'item', id: all[0] }); return; }
      if (ctrl && k === 'c') { if (picked.length) { clipboard.current = picked.map((i) => ({ ...i })); say(`Skopírované: ${picked.length}`); } return; }
      if (ctrl && k === 'v') { pasteItems(clipboard.current, ms); return; }
      if (ctrl && k === 'b') { e.preventDefault(); splitAt(); return; }
      if (ctrl || e.altKey && k !== 'x') return;
      if (e.code === 'Space') { e.preventDefault(); toggle(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') remove(e.shiftKey);
      else if (e.key === 'Escape') { setSel(null); setMulti([]); }
      else if (e.key === 'ArrowLeft') seek(((player.current?.getCurrentFrame() ?? 0) - (e.shiftKey ? FPS : 1)) / FPS * 1000);
      else if (e.key === 'ArrowRight') seek(((player.current?.getCurrentFrame() ?? 0) + (e.shiftKey ? FPS : 1)) / FPS * 1000);
      else if (k === 'm') addMarker();
      else if (k === 'n') setMagnet((v) => !v);
      else if (k === 'i') setRange((r) => ({ a: Math.round(ms), b: r && r.b > ms + MIN_MS ? r.b : dur }));
      else if (k === 'o') setRange((r) => ({ a: r && r.a < ms - MIN_MS ? r.a : 0, b: Math.round(ms) }));
      else if (k === 'x' && e.altKey) setRange(null);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  });

  // ---- SRT in and out, captions from the transcript
  const file = useRef<HTMLInputElement>(null);
  const media = useRef<HTMLInputElement>(null);
  const withCapTrack = (d: ClipDoc): ClipDoc => (d.tracks.some((t) => t.kind === 'captions') ? d : { ...d, tracks: [...d.tracks, captionsTrack()] });
  const importSrt = async (f: File) => {
    const cues = parseSrt(await f.text());
    const { captions, inEpisodeTime } = captionsFromCues(cues, doc);
    if (!captions.length) return say(cues.length ? 'V súbore nie sú titulky pre tento klip.' : 'V súbore sa nenašli titulky (čakám .srt).');
    if (doc.captions.length && !await confirmBox({ title: `Nahradiť titulky (${doc.captions.length}) titulkami zo súboru (${captions.length})?`, text: inEpisodeTime ? 'Časy v súbore sú v čase celej epizódy: posunú sa na začiatok klipu.' : undefined, ok: 'Nahradiť' })) return;
    commit((d) => withCapTrack({ ...d, captions }));
    setSel(null);
  };
  const exportSrt = () => saveBlob(new Blob([toSrt(doc.captions)], { type: 'application/x-subrip;charset=utf-8' }), `${fileName(name)}.srt`);
  const fromTranscript = async () => {
    if (!doc.episode) return say('Titulky z prepisu potrebujú epizódu.');
    try {
      const t = await loadTranscript(doc.episode.id);
      const captions = captionsFromSentences(t.sentences, doc.source.from, doc.source.to);
      if (!captions.length) return say('Prepis v tomto úseku nemá žiadne slová.');
      if (doc.captions.length && !await confirmBox({ title: 'Vyrobiť titulky znova z prepisu?', text: `Tvojich ${doc.captions.length} titulkov sa nahradí. Dá sa to vrátiť cez Späť.`, ok: 'Vyrobiť' })) return;
      commit((d) => withCapTrack({ ...d, captions, speakers: { ...t.speakerNames, ...d.speakers } }));
      setSel(null);
    } catch (e) { say((e as Error).message); }
  };

  // ---- the episode and the part of it
  const pickedSource = (p: Picked) => {
    setPicking(false);
    const lost = doc.captions.length > 0 && (doc.episode?.id !== p.episode.id || doc.source.from !== p.source.from);
    commit((d) => ({ ...withSource(d, p.episode, p.source), description: d.description || [p.episode.show, p.episode.title].filter(Boolean).join(' · ') }));
    seek(0);
    if (lost) say('Titulky patrili k inému úseku, preto zmizli.');
  };
  const setAudio = (patchA: Partial<typeof AUDIO0>, how: 'commit' | 'live' = 'commit') => (how === 'commit' ? commit : live)((d) => ({ ...d, audio: { ...(d.audio ?? AUDIO0), ...patchA } }));

  // ---- export: the dialog starts it; while it runs the top bar shows how far it is
  const [job, setJob] = useState<RenderJob | null>(null);
  const jobId = job?.id, jobState = job?.state;
  useEffect(() => {
    if (!jobId || jobState === 'done' || jobState === 'error' || exporting) return;
    const t = setInterval(async () => {
      const r = await authFetch(`/editor/api/render/${jobId}`);
      if (r.status === 404) return setJob(null);
      if (!r.ok) return;
      const next = await r.json() as RenderJob;
      setJob(next);
      if (next.state === 'done') say('Export je hotový.');
    }, 2000);
    return () => clearInterval(t);
  }, [jobId, jobState, exporting, say]);
  const busy = job?.state === 'queued' || job?.state === 'rendering';
  const onJob = useCallback((j: RenderJob | null) => setJob((cur) => j ?? (cur?.state === 'done' ? cur : null)), []);

  const speakers = speakerOrder(doc);
  const zoomBy = useCallback((k: number) => setPps((p) => Math.min(400, Math.max(10, p * k))), []);
  const top = [...doc.tracks].reverse();
  const isMedia = selItem?.type === 'video' || selItem?.type === 'audio';
  const visual = !!selItem && selItem.type !== 'audio' && selItem.type !== 'effect';
  const inspTab: InspTab = (insp === 'speed' && !isMedia) || (insp === 'color' && !visual) ? 'base' : insp;

  /** One setting, drawn by its kind. `set` is given 'live' while typing so a word is one undo step. With `kf`, a
   *  diamond next to its name adds or removes a keyframe at the playhead. */
  const control = (f: Field, p: Props, set: (v: string | number | boolean, how?: 'commit' | 'live') => void, kf?: boolean) => {
    const v = p[f.key];
    // the older switches are on until turned off; the newer ones are off until turned on
    if (f.kind === 'toggle') return <Switch key={f.key} on={OFF_BY_DEFAULT.has(f.key) ? v === true : v !== false} onChange={(on) => set(on)}>{f.label}</Switch>;
    const diamond = kf && f.kind === 'number' && ANIMATABLE.has(f.key) && selItem
      ? <button type="button" className={`kf-btn${keyHere(f.key) ? ' on' : selItem.kf?.[f.key]?.length ? ' has' : ''}`} disabled={!inItem} title={inItem ? 'Kľúčový snímok na prehrávacej hlave' : 'Prehrávacia hlava nie je na prvku'} onClick={(e) => { e.preventDefault(); toggleKey(f.key, f.def); }} />
      : null;
    return (
      <label key={f.key}><span className="label-row">{f.label}{diamond}</span>
        {f.kind === 'select' && <Select value={String(v ?? f.options[0].value)} options={f.options} onChange={(x) => set(x)} />}
        {f.kind === 'number' && <Num value={typeof v === 'number' ? v : f.def} min={f.min} max={f.max} step={f.step} unit={f.unit} onChange={(x) => set(x)} />}
        {f.kind === 'color' && <Color value={typeof v === 'string' && v ? v : '#FFFFFF'} onChange={(x) => set(x)} />}
        {f.kind === 'colorOpt' && (
          <>
            <Switch on={!!v} onChange={(on) => set(on ? '#000000' : '')}>{v ? 'Zapnutý' : 'Žiadny'}</Switch>
            {!!v && <Color value={String(v)} onChange={(x) => set(x)} />}
          </>
        )}
        {f.kind === 'text' && <textarea className="field" rows={3} value={String(v ?? '')} onFocus={mark} onChange={(e) => set(e.target.value, 'live')} />}
        {f.kind === 'asset' && <div className="field asset-field">{String(p.name ?? '') || (v ? String(v) : 'Nevybrané')}</div>}
      </label>
    );
  };
  const placeGrid = (kind: Kind, p: Props, set: (key: string) => (v: string | number | boolean, how?: 'commit' | 'live') => void, kf?: boolean) => {
    const list = placeFields(kind);
    if (!list.length) return null;
    return (
      <>
        <Section title="Umiestnenie" help={kf ? 'Dá sa aj v náhľade: potiahni rámik alebo bodku v rohu. Kosoštvorec pri hodnote pridá kľúčový snímok na prehrávacej hlave: medzi snímkami sa hodnota plynulo mení.' : 'Dá sa aj v náhľade: potiahni rámik alebo bodku v rohu.'} />
        <div className="two">{list.map((f) => control(f, p, set(f.key), kf))}</div>
      </>
    );
  };

  return (
    <div className="editor">
      {/* ---------------- top */}
      <header className="top">
        <div className="top-side">
          <button className="icon-btn" onClick={back} title="Späť na projekty"><FontAwesomeIcon icon={faArrowLeft} /></button>
          <span className={`save ${save}`}>{save === 'saved' ? 'Uložené' : save === 'saving' ? 'Ukladám…' : save === 'error' ? 'Neuložené!' : save === 'conflict' ? `Zmenil ${theirs?.updatedByName ?? 'niekto iný'}${theirs?.updatedByAgent ? ' (agent)' : ''}` : 'Zmeny…'}</span>
          {save === 'error' && <button className="btn" onClick={flush}>Uložiť znova</button>}
          {theirs && <button className="btn" onClick={() => take(theirs)} title="Tvoje neuložené zmeny sa zahodia">Vziať ich verziu</button>}
          {theirs && <button className="btn" onClick={keepMine} title="Ich zmeny sa prepíšu tvojimi">Nechať moju</button>}
          {note && <span className="note">{note}</span>}
        </div>
        <input className="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Názov projektu" spellCheck={false} />
        <div className="top-side end">
          <ModeSwitch project={project.id} before={flush} />
          <button className="icon-btn" onClick={duplicateProject} title="Duplikovať projekt"><FontAwesomeIcon icon={faCopy} /></button>
          {busy && <span className="render" onClick={() => setExporting(true)}><span className="render-bar"><i style={{ width: `${Math.round((job?.progress ?? 0) * 100)}%` }} /></span>{job?.state === 'queued' ? `Čaká (${job.waiting})` : `${Math.round((job?.progress ?? 0) * 100)} %`}</span>}
          {job?.state === 'done' && <button className="btn" onClick={() => downloadRender(job).catch((e: Error) => say(e.message))}><FontAwesomeIcon icon={faDownload} />Stiahnuť</button>}
          <button className="btn-primary" onClick={() => setExporting(true)}><FontAwesomeIcon icon={faFilm} />Exportovať</button>
        </div>
      </header>
      {job?.state === 'error' && <div className="error">Export zlyhal: {job.error}</div>}
      {audioErr && <div className="error">Zvuk sa nepodarilo načítať: {audioErr}</div>}

      <div className="work">
        {/* ---------------- left: what goes in */}
        <section className="panel left">
          <div className="tabs" style={{ gridTemplateColumns: `repeat(${TABS.length}, 1fr)` }}>
            {TABS.map((t) => <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}><FontAwesomeIcon icon={t.icon} /><span>{t.label}</span></button>)}
          </div>

          {tab === 'media' && (
            <>
              <div className="media-tools">
                <div className="seg">
                  <button className={src === 'lib' ? 'on' : ''} onClick={() => setSrc('lib')}>Knižnica <span className="count">{library.length}</span></button>
                  <button className={src === 'cms' ? 'on' : ''} onClick={() => setSrc('cms')}>CMS</button>
                </div>
                <input ref={media} type="file" multiple hidden accept="audio/*,image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime" onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
                <button className="btn-primary" onClick={() => media.current?.click()} title="Nahrať do knižnice Kurátora (priečinok Strih)"><FontAwesomeIcon icon={faArrowUpFromBracket} />{uploading ? `Nahrávam (${uploading})…` : 'Nahrať'}</button>
              </div>
              <div className="media-tools">
                <label className="search grow"><input placeholder={src === 'lib' ? 'Hľadať v knižnici…' : 'Hľadať v CMS…'} value={mq} onChange={(e) => setMq(e.target.value)} spellCheck={false} /></label>
              </div>
              <div className="media-tools chips">
                {([['all', 'Všetko'], ['image', 'Obrázky'], ['video', 'Videá'], ['audio', 'Zvuk']] as const).map(([k, label]) => <button key={k} className={mKind === k ? 'chip on' : 'chip'} onClick={() => setMKind(k)}>{label}</button>)}
                <Help>Potiahni súbor na vrstvu časovej osi (na čiaru medzi vrstvami: nová vrstva), alebo naň klikni: pribudne na prehrávaciu hlavu. Pri zvuku a videu sa najprv otvorí okno, kde vyberieš úsek. Súbor z počítača sem môžeš pretiahnuť: nahrá sa do knižnice.</Help>
              </div>
              <div className="scroll pad" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files); }}>
                {(src === 'lib' ? libErr : cmsErr) && <div className="warn">{src === 'lib' ? libErr : cmsErr}</div>}
                {src === 'cms' && !cmsFiles && !cmsErr && <div className="dim">Načítavam…</div>}
                {!shownMedia.length && !(src === 'cms' && !cmsFiles) && <div className="drop">{mq || mKind !== 'all' ? 'Nič tomu nezodpovedá.' : 'Prázdne. Pretiahni sem súbor.'}</div>}
                <div className="assets">
                  {shownMedia.slice(0, 180).map((a) => (
                    <div key={a.id} className="asset drag" onPointerDown={(e) => dragStart(e, { kind: 'asset', asset: a, label: a.name }, () => addAsset(a))} title={a.name}>
                      <div className="asset-thumb">{a.thumb ? <img src={a.thumb} alt="" loading="lazy" draggable={false} /> : <FontAwesomeIcon icon={a.kind === 'video' ? faVideo : a.kind === 'image' ? ITEM_ICON.image : faMusic} />}</div>
                      <div className="asset-name">{a.name}</div>
                      <div className="asset-meta">{a.sub}</div>
                    </div>
                  ))}
                </div>
                {shownMedia.length > 180 && <div className="dim small">Prvých 180 z {shownMedia.length}.</div>}
              </div>
            </>
          )}

          {tab === 'elements' && (
            <div className="scroll">
              <div className="pad">
                <Section title="Pridať" help="Potiahni prvok na vrstvu časovej osi (na čiaru medzi vrstvami: nová vrstva), alebo klikni: pribudne na prehrávaciu hlavu." />
                <div className="add-grid">
                  {ELEMENTS.map((t) => <button key={t} className="drag" onPointerDown={(e) => dragStart(e, { kind: 'new', type: t, p: {}, len: WHOLE.includes(t) ? null : 4000, label: ITEM_LABEL[t] }, () => addElement(t))}><FontAwesomeIcon icon={ITEM_ICON[t]} /><span>{ITEM_LABEL[t]}</span></button>)}
                  <button onClick={addCaptionsTrack}><FontAwesomeIcon icon={ITEM_ICON.captions} /><span>Titulky</span></button>
                </div>
                <Section title="Vrstvy" help="Horná vrstva je vo videu navrchu." />
              </div>
              {!top.length && <div className="dim pad small">Prázdny projekt.</div>}
              {top.map((t, i) => (
                <div key={t.id} className={`layer-row${selTrack?.id === t.id ? ' on' : ''}${t.hidden ? ' off' : ''}`} onClick={() => selSel({ kind: 'track', id: t.id })}>
                  <FontAwesomeIcon icon={trackIcon(t)} className="layer-icon" />
                  <span className="grow">{t.name}</span>
                  <button className="icon-btn sm" disabled={i === 0} title="Vyššie" onClick={(e) => { e.stopPropagation(); shift(t.id, 1); }}><FontAwesomeIcon icon={faArrowUp} /></button>
                  <button className="icon-btn sm" disabled={i === top.length - 1} title="Nižšie" onClick={(e) => { e.stopPropagation(); shift(t.id, -1); }}><FontAwesomeIcon icon={faArrowDown} /></button>
                  <button className="icon-btn sm" title={t.hidden ? 'Zobraziť' : 'Skryť'} onClick={(e) => { e.stopPropagation(); setTrack(t.id, (x) => ({ ...x, hidden: !x.hidden })); }}><FontAwesomeIcon icon={t.hidden ? faEyeSlash : faEye} /></button>
                </div>
              ))}
            </div>
          )}

          {tab === 'text' && <TextTab onAdd={(p) => place('text', p, 4000)} />}

          {tab === 'captions' && (
            <>
              <div className="panel-tools">
                <input ref={file} type="file" accept=".srt,text/plain" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importSrt(f); }} />
                <button className="btn" onClick={() => file.current?.click()} title="Titulky zo súboru .srt"><FontAwesomeIcon icon={faFileImport} />Import</button>
                <button className="btn" onClick={exportSrt} disabled={!caps.length} title="Stiahnuť titulky ako .srt"><FontAwesomeIcon icon={faFileExport} />Export</button>
                <button className="btn" onClick={fromTranscript} title="Vyrobiť titulky z prepisu epizódy"><FontAwesomeIcon icon={faClosedCaptioning} />Z prepisu</button>
              </div>
              <div className="scroll">
                {caps.length > 0 && !doc.tracks.some((t) => t.kind === 'captions' && !t.hidden) && <div className="warn">Stopa titulkov chýba. <button className="link" onClick={addCaptionsTrack}>Pridať</button></div>}
                {!caps.length && <div className="dim pad small">Žiadne titulky. <Help>Vyrob ich „Z prepisu“ (treba epizódu), nahraj .srt, alebo píš ručne: tlačidlo Titulok nad časovou osou alebo dvojklik do riadka titulkov.</Help></div>}
                {caps.map((c) => (
                  <CaptionRow key={c.id} c={c} on={c.id === selCap?.id} now={c === current} color={speakerColor(doc, c.speaker, ON_DARK)} name={c.speaker ? doc.speakers[c.speaker] || c.speaker : ''}
                    onPick={() => { selSel({ kind: 'caption', id: c.id }); seek(c.start + 1); }} onFocus={mark} onText={(text) => patch(c.id, (x) => withText(x, text), 'live')} />
                ))}
              </div>
            </>
          )}

          {tab === 'transitions' && <TransitionsTab items={picked} onApply={applyPicked} />}
          {tab === 'effects' && <EffectsTab items={picked} onApply={applyPicked} onAddEffect={(style) => place('effect', { style }, 4000)} />}

          {tab === 'project' && (
            <div className="scroll pad form">
              <Section title="Zvuk a dĺžka" />
              {doc.episode ? (
                <>
                  <div className="small"><b>{doc.episode.title}</b><div className="dim">{doc.episode.show ? `${doc.episode.show} · ` : ''}{clock(doc.source.from)} – {clock(doc.source.to)} · {Math.round(dur / 1000)} s</div></div>
                  <div className="actions">
                    <button className="btn" onClick={() => setPicking(true)}>Zmeniť úsek</button>
                    <button className="btn danger" onClick={() => commit((d) => withSource(d, null, { from: 0, to: durationMs(d) }))}>Odobrať zvuk</button>
                  </div>
                </>
              ) : (
                <>
                  <label>Dĺžka klipu<Num value={dur} scale={1000} digits={1} step={1} unit="s" min={1000} max={MAX_MS} onChange={(v) => commit((d) => withSource(d, null, { from: 0, to: v }))} /></label>
                  <button className="btn" onClick={() => setPicking(true)}><FontAwesomeIcon icon={faPlus} />Vybrať epizódu a úsek</button>
                </>
              )}
              <Section title="Popis príspevku" help="Text pod reel. Vo videu nie je, vidno ho v náhľade Instagramu." />
              <textarea className="field" rows={5} value={doc.description} onFocus={mark} onChange={(e) => live((d) => ({ ...d, description: e.target.value }))} />
              <button className="btn" onClick={() => navigator.clipboard.writeText(doc.description).then(() => say('Popis je v schránke.'), () => {})}><FontAwesomeIcon icon={faCopy} />Kopírovať popis</button>
              <Section title="Hlasy" help="Meno sa ukazuje nad titulkom, každý hlas má svoju farbu." />
              {speakers.map((s) => (
                <div key={s} className="speaker"><i style={{ background: speakerColor(doc, s, ON_DARK) }} /><span>{s}</span>
                  <input className="field" value={doc.speakers[s] ?? ''} onFocus={mark} onChange={(e) => live((d) => ({ ...d, speakers: { ...d.speakers, [s]: e.target.value } }))} placeholder="Meno" />
                </div>
              ))}
              <button className="btn" onClick={() => commit((d) => { let n = 1; while (speakerOrder(d).includes(`S${n}`)) n++; return { ...d, speakers: { ...d.speakers, [`S${n}`]: '' } }; })}><FontAwesomeIcon icon={faPlus} />Pridať hlas</button>
            </div>
          )}
        </section>

        {/* ---------------- player */}
        <section className="player">
          <div className="panel-head"><span>Prehrávač</span><span className="dim">1080 × 1920 · {FPS} fps</span></div>
          <div className="stage-wrap">
            <div className="stage" ref={stage}>
              <Player ref={player} component={Clip} inputProps={inputProps} durationInFrames={frames} fps={FPS} compositionWidth={WIDTH} compositionHeight={HEIGHT}
                style={{ width: '100%', height: '100%', borderRadius: 8, overflow: 'hidden' }} acknowledgeRemotionLicense spaceKeyToPlayOrPause={false} clickToPlay={false} doubleClickToFullscreen={false} />
              {!doc.tracks.length && <div className="stage-empty">Prázdny projekt</div>}
              <StageEdit scale={scale} box={target ? boxOf(target.kind, target.p) : null} rot={typeof target?.p.rot === 'number' ? target.p.rot : 0} onPickAt={pickAt}
                onMark={() => { mark(); startP.current = target?.p ?? {}; }}
                onMove={(x, y) => setTarget((p) => ({ ...p, x, y }))}
                onScale={(f) => { if (target) setTarget(() => scaled(target.kind, startP.current, f)); }} />
              <InstaOverlay scale={scale} description={doc.description} insta={insta} zone={zone} />
            </div>
          </div>
          <div className="player-bar">
            <span className="time">{clock(ms, true)} <span className="dim">/ {clock(dur, true)}</span></span>
            <button className="play" onClick={toggle} title="Prehrať / stop (medzerník)"><FontAwesomeIcon icon={playing ? faPause : faPlay} /></button>
            <span className="player-right">
              <Chip on={insta} onChange={setInsta} icon={faMobileScreen} title="Ako to bude vyzerať v Instagrame">Instagram</Chip>
              <Chip on={zone} onChange={setZone} icon={faCropSimple} title="Rámik, v ktorom má ostať všetko dôležité">Bezpečná zóna</Chip>
            </span>
          </div>
        </section>

        {/* ---------------- right: the selected thing */}
        <section className="panel right">
          {selCap ? (
            <>
              <div className="panel-head"><span><FontAwesomeIcon icon={ITEM_ICON.captions} /> Titulok</span><span className="dim">{clock(selCap.start, true)}</span></div>
              <div className="scroll pad form">
                <label><span className="label-row">Text<Help>Oprava preklepu nemení časy slov; iný počet slov ich rozloží nanovo. Vzhľad a miesto titulkov sa nastavujú na stope titulkov.</Help></span><textarea className="field" rows={3} value={selCap.text} onFocus={mark} onChange={(e) => patch(selCap.id, (x) => withText(x, e.target.value), 'live')} /></label>
                <div className="two">
                  <label>Začiatok<Num value={selCap.start} scale={1000} digits={2} step={0.05} unit="s" min={caps[caps.indexOf(selCap) - 1]?.end ?? 0} max={selCap.end - MIN_MS} onChange={(v) => patch(selCap.id, (x) => resized(x, v, x.end))} /></label>
                  <label>Koniec<Num value={selCap.end} scale={1000} digits={2} step={0.05} unit="s" min={selCap.start + MIN_MS} max={caps[caps.indexOf(selCap) + 1]?.start ?? dur} onChange={(v) => patch(selCap.id, (x) => resized(x, x.start, v))} /></label>
                </div>
                <label>Hlas
                  <Select value={selCap.speaker ?? ''} onChange={(v) => patch(selCap.id, (x) => ({ ...x, speaker: v || null }))}
                    options={[{ value: '', label: 'Bez mena' }, ...speakers.map((s) => ({ value: s, label: doc.speakers[s] ? `${doc.speakers[s]} (${s})` : s }))]} />
                </label>
                <div className="actions">
                  <button className="btn" onClick={() => patch(selCap.id, (x) => moved(x, Math.min(Math.max(ms, caps[caps.indexOf(selCap) - 1]?.end ?? 0), (caps[caps.indexOf(selCap) + 1]?.start ?? dur) - (x.end - x.start))))} title="Presunúť titulok na prehrávaciu hlavu">Začať tu</button>
                  <button className="btn" onClick={splitAt}><FontAwesomeIcon icon={faScissors} />Rozdeliť</button>
                  <button className="btn" onClick={mergeNext} disabled={caps.indexOf(selCap) === caps.length - 1}><FontAwesomeIcon icon={faObjectGroup} />Spojiť s ďalším</button>
                  <button className="btn danger" onClick={() => remove()}><FontAwesomeIcon icon={faTrash} />Zmazať</button>
                </div>
                <div className="dim small">{tokenize(selCap.text).length} slov · {((selCap.end - selCap.start) / 1000).toFixed(2)} s{capTrack && <> · <button className="link" onClick={() => selSel({ kind: 'track', id: capTrack.id })}>vzhľad titulkov</button></>}</div>
              </div>
            </>
          ) : selItem && selP ? (
            <>
              <div className="panel-head"><span><FontAwesomeIcon icon={ITEM_ICON[selItem.type]} /> {ITEM_LABEL[selItem.type]}{multi.length > 1 ? ` + ${multi.length - 1}` : ''}</span><span className="dim">{selHit?.track.name}</span></div>
              <div className="insp-tabs">
                <Seg value={inspTab} onChange={setInsp} options={[
                  { value: 'base', label: 'Základ' }, { value: 'anim', label: 'Efekty' },
                  ...(isMedia ? [{ value: 'speed' as InspTab, label: 'Rýchlosť' }] : []), ...(visual ? [{ value: 'color' as InspTab, label: 'Farba' }] : []),
                ]} />
              </div>
              <div className="scroll pad form">
                {inspTab === 'base' && (
                  <>
                    {fieldsOf(selItem.type, selP).map((f) => control(f, selP, (val, how) => setProp(f.key, val, how), true))}
                    {isMedia && !!assetUrls[String(selItem.p.asset ?? '')] && <button className="btn" onClick={rePick}><FontAwesomeIcon icon={faScissors} />Vybrať úsek zo súboru</button>}
                    {placeGrid(selItem.type, selP, (key) => (val, how) => setProp(key, val, how), true)}
                    {keysAtPlayhead.length > 0 && (
                      <label><span className="label-row">Pohyb od tohto snímku<Help>Ako sa hodnoty menia smerom k ďalšiemu kľúčovému snímku.</Help></span>
                        <Select value={(keysAtPlayhead[0][2] ?? 'linear') as Ease} onChange={setEase} options={[{ value: 'linear', label: 'Rovnomerne' }, { value: 'smooth', label: 'Plynulo' }, { value: 'in', label: 'Zrýchlenie' }, { value: 'out', label: 'Spomalenie' }, { value: 'hold', label: 'Skok' }]} />
                      </label>
                    )}
                    <Section title="Vrstva a čas" />
                    <label>Vrstva
                      <Select value={selHit!.track.id} onChange={sendTo} options={[...[...doc.tracks].reverse().filter((t) => t.kind === 'items').map((t) => ({ value: t.id, label: t.name })), { value: 'new', label: '+ Nová vrstva navrchu' }]} />
                    </label>
                    <div className="two">
                      <label>Od<Num value={selItem.start} scale={1000} digits={2} step={0.1} unit="s" min={0} max={selItem.end - MIN_MS} onChange={(v) => setItem(selItem.id, (x) => ({ ...x, start: v }))} /></label>
                      <label>Do<Num value={Math.min(selItem.end, dur)} scale={1000} digits={2} step={0.1} unit="s" min={selItem.start + MIN_MS} max={dur} onChange={(v) => setItem(selItem.id, (x) => ({ ...x, end: v }))} /></label>
                    </div>
                    <div className="actions">
                      <button className="btn" onClick={splitAt}><FontAwesomeIcon icon={faScissors} />Rozdeliť</button>
                      <button className="btn" onClick={duplicate}><FontAwesomeIcon icon={faCopy} />Duplikovať</button>
                      <button className="btn" onClick={() => { if (selHit && isFree(selHit.track, 0, dur, selItem.id)) setItem(selItem.id, (x) => ({ ...x, start: 0, end: dur })); else say('Na vrstve sú ďalšie prvky.'); }}>Celý klip</button>
                      <button className="btn danger" onClick={() => remove()}><FontAwesomeIcon icon={faTrash} />Zmazať</button>
                    </div>
                  </>
                )}
                {inspTab === 'anim' && <FxStack item={selItem} at={inItem ? ms - selItem.start : null} onStart={mark} change={(fn, how) => setItem(selItem.id, fn, how)} />}
                {inspTab === 'speed' && <SpeedPanel item={selItem} set={(k, v) => setItem(selItem.id, (i) => ({ ...i, p: { ...i.p, [k]: v, ...(k === 'curve' || k === 'reverse' ? { seg0: 0, seg1: 1, segLen: i.end - i.start } : {}) } }))} onSpeed={setSpeed} />}
                {inspTab === 'color' && <ColorPanel item={selItem} onStart={mark} set={(k, v, how) => setItem(selItem.id, (i) => ({ ...i, p: { ...i.p, [k]: v } }), how)} />}
              </div>
            </>
          ) : sel?.kind === 'audio' ? (
            <>
              <div className="panel-head"><span><FontAwesomeIcon icon={faMusic} /> Zvuk epizódy</span><span className="dim">{doc.episode ? `${Math.round(dur / 1000)} s` : 'žiadny'}</span></div>
              <div className="scroll pad form">
                {doc.episode ? (
                  <>
                    <div className="small"><b>{doc.episode.title}</b><div className="dim">{doc.episode.show ? `${doc.episode.show} · ` : ''}{clock(doc.source.from)} – {clock(doc.source.to)} z epizódy</div></div>
                    <Section title="Zvuk" help="Prelínanie nastavíš aj ťahaním bodiek v rohoch vlny na časovej osi." />
                    <Slider label="Hlasitosť" value={audio.volume} min={0} max={2} step={0.05} def={1} onStart={mark} onChange={(v) => setAudio({ volume: v }, 'live')} />
                    <div className="two">
                      <label>Zosilnenie<Num value={audio.in} scale={1000} digits={1} step={0.1} unit="s" min={0} max={Math.max(0, dur - audio.out)} onChange={(v) => setAudio({ in: v })} /></label>
                      <label>Zoslabnutie<Num value={audio.out} scale={1000} digits={1} step={0.1} unit="s" min={0} max={Math.max(0, dur - audio.in)} onChange={(v) => setAudio({ out: v })} /></label>
                    </div>
                    <span className="label-row"><Switch on={audio.denoise} onChange={(v) => setAudio({ denoise: v })}>Potlačiť šum</Switch><Help>Server zvuk prečistí (šum, hučanie). Prvé načítanie chvíľu trvá.</Help></span>
                    <Section title="Titulky" help="Z prepisu tejto epizódy sa vyrobia pre presne tento úsek, s časom každého slova a s hlasmi." />
                    <button className="btn-primary" onClick={fromTranscript}><FontAwesomeIcon icon={faClosedCaptioning} />{caps.length ? 'Vygenerovať znova' : 'Vygenerovať titulky'}</button>
                    <Section title="Úsek" />
                    <div className="actions">
                      <button className="btn" onClick={() => setPicking(true)}>Zmeniť úsek</button>
                      <button className="btn danger" onClick={() => commit((d) => withSource(d, null, { from: 0, to: durationMs(d) }))}>Odobrať zvuk</button>
                    </div>
                  </>
                ) : (
                  <button className="btn-primary" onClick={() => setPicking(true)}><FontAwesomeIcon icon={faPlus} />Vybrať epizódu a úsek</button>
                )}
              </div>
            </>
          ) : selTrack ? (
            <>
              <div className="panel-head"><span><FontAwesomeIcon icon={trackIcon(selTrack)} /> Vrstva</span><span className="dim">{selTrack.kind === 'captions' ? 'titulky' : `${selTrack.items.length} prvkov`}</span></div>
              <div className="scroll pad form">
                <label>Názov<input className="field" value={selTrack.name} onFocus={mark} onChange={(e) => setTrack(selTrack.id, (x) => ({ ...x, name: e.target.value }), 'live')} /></label>
                {selTrack.kind === 'captions' && (
                  <>
                    <Section title="Ako vyzerajú titulky" />
                    {fieldsOf('captions', selTrack.p).map((f) => control(f, selTrack.p, (val, how) => setTrack(selTrack.id, (x) => ({ ...x, p: { ...x.p, [f.key]: val } }), how)))}
                    {placeGrid('captions', selTrack.p, (key) => (val, how) => setTrack(selTrack.id, (x) => ({ ...x, p: { ...x.p, [key]: val } }), how))}
                  </>
                )}
                {selTrack.kind === 'items' && (
                  <>
                    <Section title="Prvky" help="Na vrstve môže byť ľubovoľne veľa prvkov za sebou." />
                    {sorted(selTrack.items).map((i) => (
                      <button key={i.id} className="item-row" onClick={() => { selSel({ kind: 'item', id: i.id }); seek(i.start + 1); }}>
                        <FontAwesomeIcon icon={ITEM_ICON[i.type]} /><span className="grow">{itemLabel(i)}</span><span className="item-time">{clock(i.start, true)}–{clock(i.end, true)}</span>
                      </button>
                    ))}
                  </>
                )}
                <div className="actions">
                  <button className="btn" onClick={() => setTrack(selTrack.id, (x) => ({ ...x, hidden: !x.hidden }))}><FontAwesomeIcon icon={selTrack.hidden ? faEye : faEyeSlash} />{selTrack.hidden ? 'Zobraziť' : 'Skryť'}</button>
                  <button className="btn danger" onClick={() => remove()}><FontAwesomeIcon icon={faTrash} />Zmazať vrstvu</button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="panel-head"><span>Vlastnosti</span></div>
              <div className="scroll pad">
                <div className="dim small">Nič nie je vybrané. <Help>Klikni na vec v náhľade alebo na časovej osi.</Help></div>
                <Section title="Skratky" />
                <ul className="keys">{KEYS.map(([k, v]) => <li key={k}><kbd>{k}</kbd> {v}</li>)}</ul>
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
          <button className="tool" onClick={splitAt} title="Rozdeliť na prehrávacej hlave (Ctrl+B)"><FontAwesomeIcon icon={faScissors} />Rozdeliť</button>
          <button className="tool" onClick={duplicate} disabled={!picked.length} title="Duplikovať vybrané"><FontAwesomeIcon icon={faCopy} />Duplikovať</button>
          <button className="tool" onClick={() => remove()} disabled={!sel} title="Zmazať vybrané (Delete)"><FontAwesomeIcon icon={faTrash} />Zmazať</button>
          <button className="icon-btn" onClick={() => remove(true)} disabled={sel?.kind !== 'item'} title="Zmazať a posunúť ďalšie na vrstve doľava (Shift+Delete)"><FontAwesomeIcon icon={faTrashCan} /></button>
          <i className="sep" />
          <button className="tool" onClick={() => place('text', {}, 4000)} title="Nový text na prehrávacej hlave"><FontAwesomeIcon icon={faFont} />Text</button>
          <button className="tool" onClick={() => addCaption(ms)} title="Nový titulok na prehrávacej hlave"><FontAwesomeIcon icon={faPlus} />Titulok</button>
          <button className="icon-btn" onClick={addMarker} title="Značka na prehrávacej hlave (M)"><FontAwesomeIcon icon={faBookmark} /></button>
        </div>
        <div className="tool-group">
          {range && <button className="chip on" onClick={() => setRange(null)} title="Vyznačený úsek (I, O). Klik ho zruší.">{clock(range.a, true)}–{clock(range.b, true)} ×</button>}
          <Chip on={magnet} onChange={setMagnet} icon={faMagnet} title="Prichytávanie (N)" />
          <Chip on={showBeats} onChange={setShowBeats} icon={faDrum} title="Rytmus zvuku epizódy na pravítku (prichytáva sa naň)" />
          <i className="sep" />
          <button className="icon-btn" onClick={() => zoomBy(1 / 1.4)} title="Oddialiť"><FontAwesomeIcon icon={faMagnifyingGlassMinus} /></button>
          <input className="range" type="range" min={Math.log(10)} max={Math.log(400)} step={0.01} value={Math.log(pps)} onChange={(e) => setPps(Math.exp(Number(e.target.value)))} title="Priblíženie časovej osi" />
          <button className="icon-btn" onClick={() => zoomBy(1.4)} title="Priblížiť"><FontAwesomeIcon icon={faMagnifyingGlassPlus} /></button>
        </div>
      </div>
      <Timeline doc={doc} ms={ms} playing={playing} pps={pps} sel={sel} peaks={peaks} multi={multi} onMulti={setMulti} beats={beats} range={range} magnet={magnet} changed={changed}
        onSel={selSel} onSeek={seek} onMark={mark} onLive={live} onCommit={commit} onAddCaption={addCaption} onZoom={zoomBy} onPickSource={() => setPicking(true)} onDropFx={dropFx} onDropNew={dropNew} />

      {picking && (
        <div className="overlay">
          <SourcePicker title="Z ktorej epizódy a ktorý úsek?" ok="Použiť úsek" init={doc.episode ? { episode: doc.episode.id, from: doc.source.from, to: doc.source.to } : undefined} onCancel={() => setPicking(false)} onDone={pickedSource} />
        </div>
      )}
      {exporting && <ExportDialog project={project.id} name={name} doc={doc} assets={assetUrls} range={range} ready={!doc.episode || !!audioUrl} before={flush} onClose={() => setExporting(false)} onJob={onJob} />}
      {clipper && <Clipper src={clipper.src} room={clipper.room} init={clipper.init} onCancel={() => setClipper(null)} onPick={clipper.onPick} />}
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
