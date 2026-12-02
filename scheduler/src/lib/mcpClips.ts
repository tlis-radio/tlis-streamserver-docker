// MCP tools for Strih (the clip editor): list, read, make, change and file away clip projects.
// Every change is saved at once and anyone who has the project open in the editor sees it live, so an agent can
// build a clip while a person watches (and the person's own unsaved changes are never silently overwritten: see
// `base` in lib/clips.ts). The document format is the editor's own (editor/src/doc.ts); this file only knows enough
// of it to apply small edits by id.
import { HttpError, type User } from './auth';
import type { Tool } from './mcpStats';
import { clipVersion, createClip, duplicateClip, listClipFolders, listClips, loadClip, moveClips, renameClipFolder, saveClip } from './clips';
import path from 'node:path';
import { db, schema } from '@/db';
import { fileKind, libraryPath, readTags, saveUpload } from './library';
import { cleanPath, createFolder } from './folders';
import { trackOut } from './tracks';

const MAX_IMPORT = 400 * 1024 * 1024;
/** Strih media from a public address (a stock picture or video) straight into the library, fetched by the server. */
async function importMedia(u: User, a: Json) {
  const url = new URL(String(a.url ?? ''));
  if (url.protocol !== 'https:') throw new HttpError(400, 'Only https addresses.');
  const host = url.hostname;
  if (host === 'localhost' || /^(\d+\.){3}\d+$/.test(host) || host.includes(':') || !host.includes('.')) throw new HttpError(400, 'Only public host names.');
  const name = String(a.name ?? '').trim() || path.basename(url.pathname);
  const what = fileKind(name);
  if (what !== 'image' && what !== 'video') throw new HttpError(400, 'name must end in .jpg, .png, .webp, .gif, .mp4, .webm or .mov');
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (TLIS Strih)' }, redirect: 'follow' });
  if (!r.ok || !r.body) throw new HttpError(502, `Download failed: HTTP ${r.status}`);
  if (Number(r.headers.get('content-length') ?? 0) > MAX_IMPORT) throw new HttpError(400, 'File is over 400 MB.');
  const folder = cleanPath(a.folder ?? 'Strih') || 'Strih';
  createFolder(u, folder);
  const rel = libraryPath(what, name);
  const abs = await saveUpload(r.body, rel);
  const tags = what === 'image' ? { durationSec: 0 } : await readTags(abs);
  const row = db().insert(schema.tracks).values({
    kind: what, file: rel, folder, title: path.basename(name, path.extname(name)), artist: null, genres: '[]',
    durationSec: tags.durationSec, uploadedBy: u.id, createdAt: Date.now(),
  }).returning().get();
  const t = trackOut(row);
  return { id: t.id, asset: `lib:${t.id}`, kind: t.kind, title: t.title, folder: t.folder, durationSec: t.durationSec };
}

type Json = Record<string, unknown>;
const num = { type: 'integer' };
const str = { type: 'string' };
const obj = { type: 'object' };
const time = (ms: number) => new Date(ms).toISOString();
/** how captions look when a captions track is made here (the editor's CAPTION_STYLE) */
const CAPTION_STYLE: Json = { style: 'bold', x: 500, y: 1215, scale: 1, size: 88, color: '#FFFFFF', names: true, upper: true };

let seq = 0;
const uid = () => `a${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const DOC_HINT = 'The project document (v 3): { v: 3, template, description, episode: { id, title, show } | null, source: { from, to } '
  + '(which part of the episode in ms of the episode; without an episode only to - from = the clip length counts, max 120000), '
  + 'speakers: { S1: "Name" }, captions: [{ id, start, end, text, speaker, words: [[text, startMs, endMs]] }], '
  + 'tracks: [{ id, name, kind: "items" | "captions", hidden?, p, items: [{ id, type, start, end, p, kf?, fx? }] }], audio?: { volume, in, out, denoise }, markers? }. '
  + 'Times of captions and items are ms from the start of the CLIP. Video is 1080×1920 at 30 fps; keep what must be read inside x 70–930, y 250–1500. '
  + 'Later tracks are drawn on top. Item types: background {style, color}, visualizer {style, x, y, size, color, logo}, header {x, y, scale, color, tile}, '
  + 'text {text, font, x, y, size, color, upper}, progress, image / video {asset: "lib:<trackId>" | "cms:<fileId>", fit, x, y, w, h}, audio {asset, from, volume} '
  + '(asset "ep:<episodeId>:<fromMs>-<toMs>" = that part of an episode, cut exactly on the server, max 125 s, from = 0: several parts of one episode in one clip), '
  + 'shape {shape, fill, stroke, strokeW, radius, x, y, w, h}, effect {style, amount}. A captions track\'s items are the project\'s captions and its p is their look.';

const OPS_HINT = 'Ops, applied in order: '
  + '{ op: "add_track", track: { name, kind?, p?, items? }, at? (index, default on top) } · { op: "update_track", trackId, name?, hidden?, p? (merged) } · { op: "remove_track", trackId } · '
  + '{ op: "add_item", trackId, item: { type, start, end, p } } · { op: "update_item", itemId, start?, end?, p? (merged), kf?, fx?, trackId? (moves it) } · { op: "remove_item", itemId } · '
  + '{ op: "add_caption", caption: { start, end, text, speaker?, words? } } · { op: "update_caption", captionId, start?, end?, text?, speaker?, words? } · { op: "remove_caption", captionId } · '
  + '{ op: "set", key: "description" | "speakers" | "source" | "episode" | "audio" | "template" | "markers", value }. '
  + 'New tracks, items and captions get an id when they have none; the answer lists the ids made.';

interface Item { id: string; start: number; end: number; p: Json; [k: string]: unknown }
interface Track { id: string; name: string; kind: string; p: Json; items: Item[]; hidden?: boolean }
interface Caption { id: string; start: number; end: number; text: string; speaker: string | null; words: unknown[] }
interface Doc { tracks: Track[]; captions: Caption[]; [k: string]: unknown }

function asDoc(raw: unknown): Doc {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Doc;
  if (!Array.isArray(d.tracks)) d.tracks = [];
  if (!Array.isArray(d.captions)) d.captions = [];
  return d;
}

/** Words spread evenly over a caption's time, when the agent gave only the text. */
function spread(text: string, start: number, end: number) {
  const w = text.split(/\s+/).filter(Boolean);
  const step = (end - start) / Math.max(1, w.length);
  return w.map((x, i) => [x, Math.round(start + i * step), Math.round(start + (i + 1) * step)]);
}

function findItem(d: Doc, id: unknown) {
  for (const t of d.tracks) { const i = t.items.findIndex((x) => x.id === id); if (i >= 0) return { t, i }; }
  throw new HttpError(404, `item ${id} not found`);
}
function findTrack(d: Doc, id: unknown) {
  const t = d.tracks.find((x) => x.id === id);
  if (!t) throw new HttpError(404, `track ${id} not found`);
  return t;
}
function findCaption(d: Doc, id: unknown) {
  const c = d.captions.find((x) => x.id === id);
  if (!c) throw new HttpError(404, `caption ${id} not found`);
  return c;
}
const ms = (v: unknown, name: string) => { const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new HttpError(400, `${name} must be ms ≥ 0`); return Math.round(n); };

function apply(d: Doc, ops: Json[]) {
  const made: string[] = [];
  for (const o of ops) {
    switch (o.op) {
      case 'add_track': {
        const t = (o.track ?? {}) as Partial<Track>;
        const track: Track = { id: t.id || uid(), name: String(t.name ?? `Vrstva ${d.tracks.length + 1}`), kind: t.kind === 'captions' ? 'captions' : 'items', p: t.p ?? (t.kind === 'captions' ? { ...CAPTION_STYLE } : {}), items: (t.items ?? []).map((i) => ({ ...i, id: i.id || uid(), p: i.p ?? {} })) };
        const at = o.at === undefined ? d.tracks.length : Math.max(0, Math.min(d.tracks.length, Number(o.at)));
        d.tracks.splice(at, 0, track);
        made.push(track.id, ...track.items.map((i) => i.id));
        break;
      }
      case 'update_track': {
        const t = findTrack(d, o.trackId);
        if (o.name !== undefined) t.name = String(o.name);
        if (o.hidden !== undefined) t.hidden = !!o.hidden;
        if (o.p) t.p = { ...t.p, ...(o.p as Json) };
        break;
      }
      case 'remove_track': d.tracks = d.tracks.filter((t) => t.id !== findTrack(d, o.trackId).id); break;
      case 'add_item': {
        const t = findTrack(d, o.trackId);
        if (t.kind === 'captions') throw new HttpError(400, 'a captions track holds captions: use add_caption');
        const i = (o.item ?? {}) as Partial<Item>;
        if (!i.type) throw new HttpError(400, 'item.type is required');
        const item: Item = { ...i, id: i.id || uid(), start: ms(i.start ?? 0, 'start'), end: ms(i.end, 'end'), p: i.p ?? {} };
        if (item.end <= item.start) throw new HttpError(400, 'end must be after start');
        t.items.push(item);
        t.items.sort((a, b) => a.start - b.start);
        made.push(item.id);
        break;
      }
      case 'update_item': {
        const { t, i } = findItem(d, o.itemId);
        const it = { ...t.items[i] };
        if (o.start !== undefined) it.start = ms(o.start, 'start');
        if (o.end !== undefined) it.end = ms(o.end, 'end');
        if (it.end <= it.start) throw new HttpError(400, 'end must be after start');
        if (o.p) it.p = { ...it.p, ...(o.p as Json) };
        if (o.kf !== undefined) it.kf = o.kf;
        if (o.fx !== undefined) it.fx = o.fx;
        t.items.splice(i, 1);
        const to = o.trackId !== undefined ? findTrack(d, o.trackId) : t;
        to.items.push(it);
        to.items.sort((a, b) => a.start - b.start);
        break;
      }
      case 'remove_item': { const { t, i } = findItem(d, o.itemId); t.items.splice(i, 1); break; }
      case 'add_caption': {
        const c = (o.caption ?? {}) as Partial<Caption>;
        const start = ms(c.start, 'start'), end = ms(c.end, 'end');
        if (end <= start) throw new HttpError(400, 'end must be after start');
        const text = String(c.text ?? '').trim();
        const cap: Caption = { id: c.id || uid(), start, end, text, speaker: c.speaker ?? null, words: Array.isArray(c.words) && c.words.length ? c.words : spread(text, start, end) };
        d.captions.push(cap);
        d.captions.sort((a, b) => a.start - b.start);
        // captions are drawn by a captions track: make one when there is none
        if (!d.tracks.some((t) => t.kind === 'captions')) { const t: Track = { id: uid(), name: 'Titulky', kind: 'captions', p: { ...CAPTION_STYLE }, items: [] }; d.tracks.push(t); made.push(t.id); }
        made.push(cap.id);
        break;
      }
      case 'update_caption': {
        const c = findCaption(d, o.captionId);
        const timed = o.start !== undefined || o.end !== undefined;
        if (o.start !== undefined) c.start = ms(o.start, 'start');
        if (o.end !== undefined) c.end = ms(o.end, 'end');
        if (c.end <= c.start) throw new HttpError(400, 'end must be after start');
        if (o.speaker !== undefined) c.speaker = (o.speaker as string | null) ?? null;
        if (o.words !== undefined) c.words = o.words as unknown[];
        if (o.text !== undefined) { c.text = String(o.text); if (o.words === undefined) c.words = spread(c.text, c.start, c.end); }
        else if (timed && o.words === undefined) c.words = spread(c.text, c.start, c.end);
        d.captions.sort((a, b) => a.start - b.start);
        break;
      }
      case 'remove_caption': d.captions = d.captions.filter((c) => c.id !== findCaption(d, o.captionId).id); break;
      case 'set': {
        const keys = ['description', 'speakers', 'source', 'episode', 'audio', 'template', 'markers'];
        if (!keys.includes(String(o.key))) throw new HttpError(400, `set: key must be one of ${keys.join(', ')}`);
        d[String(o.key)] = o.value;
        break;
      }
      default: throw new HttpError(400, `unknown op ${String(o.op)}`);
    }
  }
  return made;
}

const projectOut = (p: ReturnType<typeof loadClip>) => ({
  id: p.id, name: p.name, folder: p.folder, owner: p.ownerName, updatedBy: p.updatedByName, updatedByAgent: p.updatedByAgent,
  updatedAt: p.updatedAt, doc: p.doc,
});

export const CLIP_TOOLS: Tool[] = [
  {
    name: 'list_clip_projects',
    description: 'Strih: the clip projects (newest change first) with folder, episode, length and number of captions. folder filters by folder (add recursive=true for subfolders), search matches the name or episode.',
    inputSchema: { type: 'object', properties: { folder: str, recursive: { type: 'boolean' }, search: str } },
    run: (_u, a) => {
      const q = String(a.search ?? '').toLowerCase();
      const f = a.folder !== undefined ? String(a.folder).replace(/^\/+|\/+$/g, '') : undefined;
      return listClips()
        .filter((p) => (f === undefined || p.folder === f || (a.recursive && (f === '' || p.folder.startsWith(`${f}/`))))
          && (!q || `${p.name} ${p.episodeTitle ?? ''}`.toLowerCase().includes(q)))
        .map((p) => ({ id: p.id, name: p.name, folder: p.folder, episode: p.episodeTitle, durationMs: p.durationMs, captions: p.captions, updatedBy: p.updatedByName, updatedAt: time(p.updatedAt) }));
    },
  },
  {
    name: 'list_clip_folders',
    description: 'Strih: the folders of clip projects (virtual paths like "Relácie/Ranné") with how many projects are inside, subfolders included. A folder exists while a project is in it.',
    inputSchema: { type: 'object', properties: {} },
    run: () => listClipFolders(),
  },
  {
    name: 'get_clip_project',
    description: `Strih: one clip project with its whole document. updatedAt is its version: pass it as base when changing it. ${DOC_HINT}`,
    inputSchema: { type: 'object', properties: { id: num }, required: ['id'] },
    run: (_u, a) => projectOut(loadClip(Number(a.id))),
  },
  {
    name: 'create_clip_project',
    description: 'Strih: a new clip project. Without doc it is blank (no episode, no tracks) and lengthMs long (default 30000, max 120000). Answers the project with its id.',
    inputSchema: { type: 'object', properties: { name: str, folder: str, lengthMs: num, doc: obj }, required: ['name'] },
    run: (u, a) => {
      const len = Math.max(1000, Math.min(120_000, Number(a.lengthMs) || 30_000));
      const doc = a.doc ?? { v: 3, template: 'blank', description: '', episode: null, source: { from: 0, to: len }, speakers: {}, captions: [], tracks: [] };
      return projectOut(loadClip(createClip(u, { name: String(a.name ?? ''), folder: a.folder, doc })));
    },
  },
  {
    name: 'duplicate_clip_project',
    description: 'Strih: a copy of a clip project (same folder unless folder is given), named "<name> (kópia)" unless name is given. Answers the copy.',
    inputSchema: { type: 'object', properties: { id: num, name: str, folder: str }, required: ['id'] },
    run: (u, a) => projectOut(loadClip(duplicateClip(u, Number(a.id), a.name, a.folder))),
  },
  {
    name: 'edit_clip_project',
    description: `Strih: change a clip project with small edits by id; saved at once, and whoever has it open in the editor sees it live. ${OPS_HINT} `
      + 'base = the updatedAt you read: when someone changed the project since, nothing is changed (read it again). Answers the new version and the ids made. '
      + 'Prefer a few edits per call, so a person watching sees the clip being built.',
    inputSchema: { type: 'object', properties: { id: num, base: num, ops: { type: 'array', items: obj } }, required: ['id', 'ops'] },
    run: (u, a) => {
      const p = loadClip(Number(a.id));
      if (a.base !== undefined && Number(a.base) !== p.updatedAt) throw new HttpError(409, `project changed since ${a.base} (now ${p.updatedAt}, by ${p.updatedByName}): read it again`);
      const d = asDoc(p.doc);
      const made = apply(d, Array.isArray(a.ops) ? a.ops as Json[] : []);
      const updatedAt = saveClip(u, p.id, { doc: d, base: p.updatedAt });
      return { id: p.id, updatedAt, made };
    },
  },
  {
    name: 'update_clip_project',
    description: `Strih: rename a clip project, move it to a folder, or replace its whole document (doc). base = the updatedAt you read (refused when it changed since). ${DOC_HINT}`,
    inputSchema: { type: 'object', properties: { id: num, name: str, folder: str, doc: obj, base: num }, required: ['id'] },
    run: (u, a) => {
      const id = Number(a.id);
      const updatedAt = saveClip(u, id, { name: a.name as string | undefined, folder: a.folder, doc: a.doc, base: a.base });
      return { id, updatedAt, by: clipVersion(id).updatedByName };
    },
  },
  {
    name: 'import_media',
    description: 'Strih: download a picture or a video from a public https address (e.g. Unsplash, Pixabay) into the curator library, fetched by the server. '
      + 'name = file name with its ending (.jpg/.png/.webp/.gif/.mp4/.webm/.mov), folder = library folder (default "Strih"). Answers the asset id to use in a clip ("lib:<id>").',
    inputSchema: { type: 'object', properties: { url: str, name: str, folder: str }, required: ['url', 'name'] },
    run: (u, a) => importMedia(u, a),
  },
  {
    name: 'move_clip_projects',
    description: 'Strih: put clip projects into a folder ("" = top level; a new path makes the folder).',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: num }, folder: str }, required: ['ids', 'folder'] },
    run: (u: User, a) => ({ moved: moveClips(u, a.ids as unknown[], a.folder) }),
  },
  {
    name: 'rename_clip_folder',
    description: 'Strih: rename or move a folder of clip projects; its subfolders go with it.',
    inputSchema: { type: 'object', properties: { from: str, to: str }, required: ['from', 'to'] },
    run: (u, a) => ({ moved: renameClipFolder(u, a.from, a.to) }),
  },
];
