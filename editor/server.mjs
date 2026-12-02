// TLIS Strih, the server half. It is reached only through the curator (which forwards /editor/* here), and does
// three things:
//   1. serves the editor's web app (dist/)
//   2. cuts the chosen part out of an episode's audio (ffmpeg), for the preview and for the render
//   3. renders a project into an MP4 (Remotion: headless Chrome draws the frames from bundle/)
// Media in a clip (pictures, videos, sounds) are not kept here: they live in the curator's library or in the CMS, and
// the renderer reads them from there.
// It keeps no projects and no logins: projects live in the curator (/api/clips), and every request here carries the
// user's curator login, which is checked by asking the curator who that is (/api/me).
// Episode audio comes from the curator's worker endpoint with the stack's service token, like the transcribe worker.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { renderMedia, selectComposition } from '@remotion/renderer';

const PORT = Number(process.env.PORT ?? 3000);
const CURATOR = (process.env.CURATOR_URL ?? 'http://scheduler:3000').replace(/\/$/, '');
const WORKER_TOKEN = process.env.WORKER_TOKEN ?? process.env.SCHEDULER_TOKEN ?? '';
const CACHE = process.env.CACHE_DIR ?? path.resolve('cache');
const CONCURRENCY = Math.max(1, Number(process.env.RENDER_CONCURRENCY ?? 2));
const VIDEO_CACHE = Math.max(64, Number(process.env.RENDER_VIDEO_CACHE_MB ?? 400)) * 1024 * 1024;
const KEEP_EPISODES = Math.max(1, Number(process.env.KEEP_EPISODES ?? 4)); // whole episodes kept on disk (100+ MB each)
const KEEP_HOURS = Number(process.env.KEEP_HOURS ?? 48); // cut parts and finished videos
const MAX_MS = 125_000; // two minutes and a little slack

const BASE = '/editor';
const DIST = path.resolve('dist');
const BUNDLE = path.resolve('bundle');
const CMS = (process.env.CMS_URL ?? 'https://cms.tlis.sk').replace(/\/$/, '');
const DIRS = { episodes: path.join(CACHE, 'episodes'), cuts: path.join(CACHE, 'cuts'), renders: path.join(CACHE, 'renders'), proxies: path.join(CACHE, 'proxies') };
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });
// Chrome (inside this container) fetches the cut audio from this server; the key keeps that address private
const KEY = randomBytes(24).toString('hex');

// ---------- media of a clip ----------
// The editor sends, with a render, where each used file is: a signed address in the curator's library
// (/api/tracks/<id>/audio?exp=…&sig=…) or a public file of the CMS. Nothing else is let through, and the library
// ones are read from the curator inside this stack.

function cleanAssets(map) {
  const out = {};
  for (const [id, u] of Object.entries(map && typeof map === 'object' ? map : {}).slice(0, 300)) {
    if (typeof u !== 'string' || u.length > 400) continue;
    if (/^\/api\/tracks\/\d+\/audio\?[A-Za-z0-9=&_.-]+$/.test(u)) out[id] = CURATOR + u;
    else if (u.startsWith(`${CMS}/assets/`) && /^[A-Za-z0-9/_.:-]+$/.test(u)) out[id] = u;
  }
  return out;
}

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const json = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };

// ---------- who is asking ----------

const seen = new Map(); // Authorization header -> { at, me }
async function requireUser(req) {
  const auth = req.headers.authorization ?? '';
  if (!auth) throw new HttpError(401, 'Neprihlásený.');
  const hit = seen.get(auth);
  if (hit && Date.now() - hit.at < 60_000) return hit.me;
  const r = await fetch(`${CURATOR}/api/me`, { headers: { Authorization: auth } }).catch(() => null);
  if (!r) throw new HttpError(502, 'Kurátor neodpovedá.');
  if (!r.ok) throw new HttpError(401, 'Neprihlásený.');
  const me = await r.json();
  if (!me.allowed) throw new HttpError(403, 'Tvoja rola nemá prístup.');
  if (seen.size > 500) seen.clear();
  seen.set(auth, { at: Date.now(), me });
  return me;
}

// ---------- audio: whole episode once, then the part ----------

const cleanId = (v) => { const s = String(v ?? ''); if (!/^[A-Za-z0-9_-]{1,64}$/.test(s)) throw new HttpError(400, 'Zlé id epizódy.'); return s; };
function cleanRange(from, to) {
  const a = Math.round(Number(from)), b = Math.round(Number(to));
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b <= a) throw new HttpError(400, 'Zlý úsek.');
  if (b - a > MAX_MS) throw new HttpError(400, 'Klip môže mať najviac 2 minúty.');
  return [a, b];
}
/** nr = with the noise taken out (ffmpeg afftdn) */
/** a sound item that is a part of an episode: ep:<episode id>:<fromMs>-<toMs> (the same rule as EP_ASSET in src/doc.ts) */
const EP_ASSET = /^ep:([A-Za-z0-9_-]{1,64}):(\d+)-(\d+)$/;
const cutName = (ep, from, to, nr = false) => `${ep}-${from}-${to}${nr ? '-nr' : ''}.mp3`;

const downloads = new Map(); // episode id -> promise
function episodeFile(ep) {
  const file = path.join(DIRS.episodes, ep);
  if (fs.existsSync(file)) { const now = new Date(); fs.utimesSync(file, now, now); return Promise.resolve(file); }
  if (!downloads.has(ep)) {
    downloads.set(ep, (async () => {
      const r = await fetch(`${CURATOR}/api/transcribe/worker/audio/${ep}`, { headers: { Authorization: `Bearer ${WORKER_TOKEN}` } });
      if (!r.ok || !r.body) throw new Error(`Audio epizódy sa nepodarilo stiahnuť (${r.status}).`);
      const part = `${file}.part`;
      await pipeline(Readable.fromWeb(r.body), fs.createWriteStream(part));
      fs.renameSync(part, file);
      return file;
    })().finally(() => downloads.delete(ep)));
  }
  return downloads.get(ep);
}

function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args]);
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg: ${err.trim() || code}`))));
  });
}

const cuts = new Map(); // file name -> { state: 'working' | 'error', error?, promise }
/** Makes the cut if it is not there yet. Resolves with the file path. */
function prepareCut(ep, from, to, nr = false) {
  const name = cutName(ep, from, to, nr);
  const out = path.join(DIRS.cuts, name);
  if (fs.existsSync(out)) return Promise.resolve(out);
  const running = cuts.get(name);
  if (running?.state === 'working') return running.promise;
  const job = { state: 'working', error: null, promise: null };
  job.promise = (async () => {
    const src = await episodeFile(ep);
    const tmp = `${out}.part.mp3`;
    // -ss before -i with a re-encode is exact to the sample, and a two-minute mp3 takes about a second
    await ffmpeg(['-y', '-ss', (from / 1000).toFixed(3), '-t', ((to - from) / 1000).toFixed(3), '-i', src, '-vn', ...(nr ? ['-af', 'afftdn=nf=-25:tn=1'] : []), '-ac', '2', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '192k', tmp]);
    fs.renameSync(tmp, out);
    cuts.delete(name);
    return out;
  })().catch((e) => { job.state = 'error'; job.error = e.message; console.error('cut', name, e.message); throw e; });
  job.promise.catch(() => {});
  cuts.set(name, job);
  return job.promise;
}

// ---------- videos for the preview: a light 720p copy ----------
// Stock videos are often 4K and tens of MB; the browser cannot load them in time and the preview stutters or stays
// black. The editor plays this copy instead (made once, then kept while it is used); the render keeps the original.

const LIB_URL = /^\/api\/tracks\/(\d+)\/audio\?[A-Za-z0-9=&_.-]+$/;
const proxies = new Map(); // file name -> promise
// The render uses a copy too (forRender): at most 1920 on the long side with short keyframe gaps. A 4K original
// made the compositor (which decodes and keeps frames) outgrow the container and get killed halfway.
function prepareProxy(id, u, forRender = false) {
  const out = path.join(DIRS.proxies, forRender ? `${id}.r.mp4` : `${id}.mp4`);
  if (fs.existsSync(out)) return Promise.resolve(out);
  if (!proxies.has(out)) {
    proxies.set(out, (async () => {
      const tmp = `${out}.part.mp4`;
      const v = forRender
        ? ['-vf', "scale='if(gte(iw,ih),min(1920,iw),-2)':'if(gte(iw,ih),-2,min(1920,ih))':flags=fast_bilinear", '-preset', 'veryfast', '-crf', '19', '-g', '30']
        : ['-vf', "scale=-2:'min(720,ih)'", '-preset', 'veryfast', '-crf', '28', '-g', '15'];
      await ffmpeg(['-y', '-i', u.startsWith('http') ? u : CURATOR + u, '-an', ...v, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmp]);
      fs.renameSync(tmp, out);
      return out;
    })().finally(() => proxies.delete(out)));
  }
  return proxies.get(out);
}

function sendFile(req, res, file, type, download) {
  const size = fs.statSync(file).size;
  // the renderer's Chrome reads audio and media from another local port (its bundle server), so it must be allowed to
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600', 'Access-Control-Allow-Origin': '*' };
  if (download) headers['Content-Disposition'] = `attachment; filename="${download.replace(/[^A-Za-z0-9._ -]+/g, '_')}"`;
  // a part of the file (a video is seeked, not read from its start)
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    start = Math.max(0, start); end = Math.min(size - 1, end);
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

// ---------- renders: one at a time ----------
// Every export is remembered next to its file (renders/<id>.json), so the list of exports and their downloads
// outlive a restart of this server for as long as the files are kept (KEEP_HOURS).

const renders = new Map(); // id -> { id, state, progress, error, file, name, by, createdAt, project, opts, label, size }
const queue = [];
let rendering = false;

const RES = { 540: 0.5, 720: 2 / 3, 1080: 1, 1440: 4 / 3 };
const FPS_OK = [24, 25, 30, 50, 60];
const CODECS = { h264: 'mp4', h265: 'mp4', prores: 'mov', mp3: 'mp3', wav: 'wav' };
const CRF = { h264: { low: 26, rec: 19, high: 15 }, h265: { low: 30, rec: 24, high: 20 } };
const MIME_OUT = { mp4: 'video/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav' };

/** What the export dialog sent, made safe. Old editors sent only quality: '720' | '1080'. */
function cleanOpts(b) {
  const o = b?.opts && typeof b.opts === 'object' ? b.opts : {};
  const res = RES[o.res] ? Number(o.res) : b?.quality === '720' ? 720 : 1080;
  const fps = FPS_OK.includes(Number(o.fps)) ? Number(o.fps) : 30;
  const codec = CODECS[o.codec] ? o.codec : 'h264';
  const quality = ['low', 'rec', 'high', 'custom'].includes(o.quality) ? o.quality : 'rec';
  const mbps = Math.min(80, Math.max(1, Number(o.mbps) || 12));
  const abr = [128, 192, 256, 320].includes(Number(o.abr)) ? Number(o.abr) : 192;
  const range = Array.isArray(o.range) && o.range.length === 2 && o.range.every((v) => Number.isFinite(Number(v))) && Number(o.range[1]) - Number(o.range[0]) >= 200 ? [Math.max(0, Math.round(o.range[0])), Math.round(o.range[1])] : null;
  return { res, fps, codec, quality, mbps, abr, range };
}
const audioOnly = (o) => o.codec === 'mp3' || o.codec === 'wav';
const labelOf = (o) => [
  audioOnly(o) ? `${o.codec.toUpperCase()}${o.codec === 'mp3' ? ` ${o.abr} kb/s` : ''}` : `${o.res}×${Math.round(o.res * 16 / 9)} · ${o.fps} fps · ${o.codec === 'prores' ? 'ProRes' : o.codec.toUpperCase()}`,
  !audioOnly(o) && o.codec !== 'prores' ? (o.quality === 'custom' ? `${o.mbps} Mb/s` : { low: 'nižšia kvalita', rec: 'odporúčaná kvalita', high: 'vyššia kvalita' }[o.quality]) : '',
  o.range ? 'úsek' : '',
].filter(Boolean).join(' · ');

const metaFile = (j) => path.join(DIRS.renders, `${j.id}.json`);
function remember(j) {
  const { doc: _d, assets: _a, ...keep } = j;
  try { fs.writeFileSync(metaFile(j), JSON.stringify(keep)); } catch (e) { console.error('render meta', j.id, e.message); }
}
// what was being rendered when the server stopped is gone; what was done is still there
for (const f of fs.readdirSync(DIRS.renders).filter((x) => x.endsWith('.json'))) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(DIRS.renders, f), 'utf8'));
    if (j.state !== 'done' || !fs.existsSync(j.file)) { j.state = 'error'; j.error = j.error || 'Server sa medzitým reštartoval. Spusti export znova.'; j.progress = 0; }
    renders.set(j.id, j);
  } catch { /* a broken one is skipped */ }
}

async function runNext() {
  if (rendering) return;
  const job = queue.shift();
  if (!job) return;
  rendering = true;
  job.state = 'rendering';
  remember(job);
  try {
    const { doc, opts } = job;
    const [from, to] = cleanRange(doc.source.from, doc.source.to);
    // a project without an episode is a silent clip
    let audioUrl = null;
    if (doc.episode) {
      const ep = cleanId(doc.episode.id);
      const nr = doc.audio?.denoise === true;
      await prepareCut(ep, from, to, nr);
      audioUrl = `http://127.0.0.1:${PORT}${BASE}/internal/cut/${cutName(ep, from, to, nr)}?k=${KEY}`;
    }
    // a sound item made of a part of an episode (asset ep:<episode>:<fromMs>-<toMs>) is cut here like the clip's own audio
    const assets = { ...job.assets };
    for (const t of Array.isArray(doc.tracks) ? doc.tracks : []) for (const i of Array.isArray(t.items) ? t.items : []) {
      const m = EP_ASSET.exec(typeof i.p?.asset === 'string' ? i.p.asset : '');
      if (!m || assets[m[0]]) continue;
      const ep = cleanId(m[1]);
      const [a, b] = cleanRange(m[2], m[3]);
      await prepareCut(ep, a, b);
      assets[m[0]] = `http://127.0.0.1:${PORT}${BASE}/internal/cut/${cutName(ep, a, b)}?k=${KEY}`;
    }
    // library videos are rendered from their 1920 copy (see prepareProxy)
    const vids = new Set();
    for (const t of Array.isArray(doc.tracks) ? doc.tracks : []) for (const i of Array.isArray(t.items) ? t.items : []) if (i.type === 'video' && typeof i.p?.asset === 'string') vids.add(i.p.asset);
    // all at once; the export list says how far it got
    const todo = [];
    for (const id of vids) {
      const lib = /^\/api\/tracks\/(\d+)\/audio\?/.exec(String(assets[id] ?? '').slice(CURATOR.length));
      if (lib && String(assets[id]).startsWith(CURATOR)) todo.push([id, lib[1]]);
    }
    let made = 0;
    if (todo.length) job.step = `Pripravujem videá 0/${todo.length}`;
    await Promise.all(todo.map(async ([id, track]) => {
      const file = await prepareProxy(track, assets[id], true);
      assets[id] = `http://127.0.0.1:${PORT}${BASE}/internal/proxy/${path.basename(file)}?k=${KEY}`;
      job.step = `Pripravujem videá ${++made}/${todo.length}`;
    }));
    job.step = '';
    const inputProps = { doc, audioUrl, assets, fps: opts.fps };
    const composition = await selectComposition({ serveUrl: BUNDLE, id: 'Clip', inputProps });
    const last = composition.durationInFrames - 1;
    const frameRange = opts.range ? [Math.min(last, Math.round(opts.range[0] / 1000 * opts.fps)), Math.min(last, Math.max(0, Math.round(opts.range[1] / 1000 * opts.fps) - 1))] : null;
    const video = !audioOnly(opts);
    const custom = video && opts.codec !== 'prores' && opts.quality === 'custom';
    await renderMedia({
      composition, serveUrl: BUNDLE, codec: opts.codec, inputProps, outputLocation: job.file, concurrency: CONCURRENCY,
      // stock videos are often 4K: the compositor's frame cache would grow until the container (3 GB) kills it
      offthreadVideoCacheSizeInBytes: VIDEO_CACHE, offthreadVideoThreads: 1,
      ...(video ? { scale: RES[opts.res] } : {}),
      ...(frameRange && frameRange[1] > frameRange[0] ? { frameRange } : {}),
      ...(video && opts.codec !== 'prores' ? (custom ? { videoBitrate: `${opts.mbps}M` } : { crf: CRF[opts.codec][opts.quality] }) : {}),
      ...(opts.codec === 'prores' ? { proResProfile: 'hq' } : {}),
      ...(opts.codec !== 'wav' && opts.codec !== 'prores' ? { audioBitrate: `${opts.abr}k` } : {}),
      onProgress: ({ progress }) => { job.progress = progress; },
    });
    job.state = 'done'; job.progress = 1;
    try { job.size = fs.statSync(job.file).size; } catch { /* reported as unknown */ }
  } catch (e) {
    job.state = 'error'; job.error = e.message;
    console.error('render', job.id, e);
  } finally {
    job.doc = null;
    remember(job);
    rendering = false;
    runNext();
  }
}

const publicJob = (j) => ({
  id: j.id, state: j.state, progress: j.progress, step: j.step ?? '', error: j.error, name: j.name, by: j.by, createdAt: j.createdAt, project: j.project ?? null,
  label: j.label ?? '', size: j.size ?? null, expiresAt: j.createdAt + KEEP_HOURS * 3_600_000, waiting: j.state === 'queued' ? queue.indexOf(j) + 1 : 0,
});

function readBody(req, max = 3_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > max) { reject(new HttpError(413, 'Priveľa dát.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null')); } catch { reject(new HttpError(400, 'Zlý JSON.')); } });
    req.on('error', reject);
  });
}

// ---------- routes ----------

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.json': 'application/json', '.map': 'application/json' };

async function handle(req, res) {
  const url = new URL(req.url ?? '/', 'http://x');
  let p = url.pathname;
  if (p === '/health' || p === `${BASE}/health`) return json(res, 200, { ok: true, rendering, queued: queue.length });
  if (!p.startsWith(BASE)) return json(res, 404, { error: 'not found' });
  p = p.slice(BASE.length) || '/';

  // Chrome inside this container, during a render
  if (p.startsWith('/internal/cut/')) {
    const name = path.basename(p);
    const file = path.join(DIRS.cuts, name);
    if (url.searchParams.get('k') !== KEY || !/^[A-Za-z0-9_-]+\.mp3$/.test(name) || !fs.existsSync(file)) return json(res, 404, { error: 'not found' });
    return sendFile(req, res, file, 'audio/mpeg');
  }

  // the preview copy of a library video; a <video> sends no login, so the curator's signed address is the permission
  if (p === '/proxy' && (req.method === 'GET' || req.method === 'HEAD')) {
    const u = url.searchParams.get('u') ?? '';
    const m = LIB_URL.exec(u);
    if (!m) return json(res, 400, { error: 'Zlá adresa.' });
    const ok = await fetch(CURATOR + u, { method: 'GET', headers: { Range: 'bytes=0-0' } }).then((r) => { r.body?.cancel().catch(() => {}); return r.ok; }, () => false);
    if (!ok) return json(res, 403, { error: 'Adresa už neplatí.' });
    const file = await prepareProxy(m[1], u).catch((e) => { console.error('proxy', m[1], e.message); return null; });
    if (!file) return json(res, 502, { error: 'Video sa nedá pripraviť.' });
    try { const now = new Date(); fs.utimesSync(file, now, now); } catch { /* only keeps it from the sweep */ }
    return sendFile(req, res, file, 'video/mp4');
  }

  if (p.startsWith('/internal/proxy/')) {
    const name = path.basename(p);
    const file = path.join(DIRS.proxies, name);
    if (url.searchParams.get('k') !== KEY || !/^\d+\.r\.mp4$/.test(name) || !fs.existsSync(file)) return json(res, 404, { error: 'not found' });
    return sendFile(req, res, file, 'video/mp4');
  }

  if (p.startsWith('/api/')) {
    await requireUser(req);

    // the part of the episode the clip is made of: 202 while it is being fetched and cut, then the mp3
    if (p === '/api/audio' && req.method === 'GET') {
      const ep = cleanId(url.searchParams.get('episode'));
      const [from, to] = cleanRange(url.searchParams.get('from'), url.searchParams.get('to'));
      const nr = url.searchParams.get('denoise') === '1';
      const name = cutName(ep, from, to, nr);
      const file = path.join(DIRS.cuts, name);
      if (fs.existsSync(file)) return sendFile(req, res, file, 'audio/mpeg');
      const job = cuts.get(name);
      if (job?.state === 'error') { cuts.delete(name); throw new HttpError(502, job.error); }
      prepareCut(ep, from, to, nr).catch(() => {});
      return json(res, 202, { state: 'preparing' });
    }

    if (p === '/api/render' && req.method === 'POST') {
      const me = await requireUser(req);
      const b = await readBody(req);
      const doc = b?.doc;
      if (!doc?.source || !Array.isArray(doc.captions) || !Array.isArray(doc.tracks)) throw new HttpError(400, 'Chýba projekt.');
      if (doc.episode) cleanId(doc.episode.id);
      cleanRange(doc.source.from, doc.source.to);
      const id = randomBytes(8).toString('hex');
      const opts = cleanOpts(b);
      const ext = CODECS[opts.codec];
      const job = {
        id, state: 'queued', progress: 0, error: null, doc, assets: cleanAssets(b.assets), opts, label: labelOf(opts), size: null,
        project: Number.isInteger(b.project) ? b.project : null,
        name: `${String(b.name ?? 'klip').replace(/\.(mp4|mov|mp3|wav)$/i, '').slice(0, 80)}.${ext}`, by: me.name, createdAt: Date.now(), file: path.join(DIRS.renders, `${id}.${ext}`),
      };
      renders.set(id, job); queue.push(job); remember(job); runNext();
      return json(res, 201, publicJob(job));
    }

    // the exports of a project (or all of them), newest first
    if (p === '/api/render' && req.method === 'GET') {
      const project = url.searchParams.get('project');
      const list = [...renders.values()].filter((j) => !project || String(j.project) === project).sort((a, b) => b.createdAt - a.createdAt).slice(0, 50);
      return json(res, 200, list.map(publicJob));
    }

    const m = /^\/api\/render\/([a-f0-9]{16})(\/file)?$/.exec(p);
    if (m && req.method === 'GET') {
      const job = renders.get(m[1]);
      if (!job) throw new HttpError(404, `Export už neexistuje (súbory sa držia ${KEEP_HOURS} h). Spusti ho znova.`);
      if (!m[2]) return json(res, 200, publicJob(job));
      if (job.state !== 'done' || !fs.existsSync(job.file)) throw new HttpError(404, 'Export ešte nie je hotový.');
      return sendFile(req, res, job.file, MIME_OUT[path.extname(job.file).slice(1)] ?? 'application/octet-stream', job.name);
    }
    if (m && !m[2] && req.method === 'DELETE') {
      const job = renders.get(m[1]);
      if (!job) return json(res, 200, { ok: true });
      if (job.state === 'rendering') throw new HttpError(409, 'Export práve beží.');
      if (job.state === 'queued') queue.splice(queue.indexOf(job), 1);
      renders.delete(job.id);
      fs.rmSync(job.file, { force: true }); fs.rmSync(metaFile(job), { force: true });
      return json(res, 200, { ok: true });
    }
    throw new HttpError(404, 'not found');
  }

  // the web app: hashed assets are cached for good, the page itself never
  const rel = path.normalize(p).replace(/^([/\\])+/, '');
  const file = path.join(DIST, rel);
  if (rel && file.startsWith(DIST + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': rel.startsWith('assets') ? 'public, max-age=31536000, immutable' : 'no-cache' });
    return fs.createReadStream(file).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
  fs.createReadStream(path.join(DIST, 'index.html')).pipe(res);
}

http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!(e instanceof HttpError)) console.error(e);
    if (res.headersSent) return res.end();
    json(res, e instanceof HttpError ? e.status : 500, { error: e instanceof HttpError ? e.message : 'Chyba servera.' });
  });
}).listen(PORT, () => console.log(`TLIS Strih on :${PORT}, curator ${CURATOR}, cache ${CACHE}`));

// ---------- housekeeping ----------

function sweep() {
  const old = Date.now() - KEEP_HOURS * 3_600_000;
  for (const dir of [DIRS.cuts, DIRS.renders, DIRS.proxies]) {
    for (const f of fs.readdirSync(dir)) {
      const file = path.join(dir, f);
      try { if (fs.statSync(file).mtimeMs < old) fs.rmSync(file, { force: true }); } catch { /* gone already */ }
    }
  }
  for (const [id, j] of renders) if (j.createdAt < old && j.state !== 'rendering' && j.state !== 'queued') { renders.delete(id); fs.rmSync(j.file, { force: true }); fs.rmSync(metaFile(j), { force: true }); }
  const eps = fs.readdirSync(DIRS.episodes).map((f) => ({ file: path.join(DIRS.episodes, f), at: fs.statSync(path.join(DIRS.episodes, f)).mtimeMs })).sort((a, b) => b.at - a.at);
  for (const e of eps.slice(KEEP_EPISODES)) if (Date.now() - e.at > 600_000) fs.rmSync(e.file, { force: true });
}
sweep();
setInterval(sweep, 3_600_000).unref();
