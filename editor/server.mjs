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
const KEEP_EPISODES = Math.max(1, Number(process.env.KEEP_EPISODES ?? 4)); // whole episodes kept on disk (100+ MB each)
const KEEP_HOURS = Number(process.env.KEEP_HOURS ?? 48); // cut parts and finished videos
const MAX_MS = 125_000; // two minutes and a little slack

const BASE = '/editor';
const DIST = path.resolve('dist');
const BUNDLE = path.resolve('bundle');
const CMS = (process.env.CMS_URL ?? 'https://cms.tlis.sk').replace(/\/$/, '');
const DIRS = { episodes: path.join(CACHE, 'episodes'), cuts: path.join(CACHE, 'cuts'), renders: path.join(CACHE, 'renders') };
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
const cutName = (ep, from, to) => `${ep}-${from}-${to}.mp3`;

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
function prepareCut(ep, from, to) {
  const name = cutName(ep, from, to);
  const out = path.join(DIRS.cuts, name);
  if (fs.existsSync(out)) return Promise.resolve(out);
  const running = cuts.get(name);
  if (running?.state === 'working') return running.promise;
  const job = { state: 'working', error: null, promise: null };
  job.promise = (async () => {
    const src = await episodeFile(ep);
    const tmp = `${out}.part.mp3`;
    // -ss before -i with a re-encode is exact to the sample, and a two-minute mp3 takes about a second
    await ffmpeg(['-y', '-ss', (from / 1000).toFixed(3), '-t', ((to - from) / 1000).toFixed(3), '-i', src, '-vn', '-ac', '2', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '192k', tmp]);
    fs.renameSync(tmp, out);
    cuts.delete(name);
    return out;
  })().catch((e) => { job.state = 'error'; job.error = e.message; console.error('cut', name, e.message); throw e; });
  job.promise.catch(() => {});
  cuts.set(name, job);
  return job.promise;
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

const renders = new Map(); // id -> { id, state, progress, error, file, name, by, createdAt }
const queue = [];
let rendering = false;

async function runNext() {
  if (rendering) return;
  const job = queue.shift();
  if (!job) return;
  rendering = true;
  job.state = 'rendering';
  try {
    const { doc } = job;
    const [from, to] = cleanRange(doc.source.from, doc.source.to);
    // a project without an episode is a silent clip
    let audioUrl = null;
    if (doc.episode) {
      const ep = cleanId(doc.episode.id);
      await prepareCut(ep, from, to);
      audioUrl = `http://127.0.0.1:${PORT}${BASE}/internal/cut/${cutName(ep, from, to)}?k=${KEY}`;
    }
    const inputProps = { doc, audioUrl, assets: job.assets };
    const composition = await selectComposition({ serveUrl: BUNDLE, id: 'Clip', inputProps });
    await renderMedia({
      composition, serveUrl: BUNDLE, codec: 'h264', inputProps, outputLocation: job.file,
      concurrency: CONCURRENCY, scale: job.scale, crf: 19,
      onProgress: ({ progress }) => { job.progress = progress; },
    });
    job.state = 'done'; job.progress = 1;
  } catch (e) {
    job.state = 'error'; job.error = e.message;
    console.error('render', job.id, e);
  } finally {
    job.doc = null;
    rendering = false;
    runNext();
  }
}

const publicJob = (j) => ({ id: j.id, state: j.state, progress: j.progress, error: j.error, name: j.name, by: j.by, createdAt: j.createdAt, waiting: j.state === 'queued' ? queue.indexOf(j) + 1 : 0 });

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

  if (p.startsWith('/api/')) {
    await requireUser(req);

    // the part of the episode the clip is made of: 202 while it is being fetched and cut, then the mp3
    if (p === '/api/audio' && req.method === 'GET') {
      const ep = cleanId(url.searchParams.get('episode'));
      const [from, to] = cleanRange(url.searchParams.get('from'), url.searchParams.get('to'));
      const name = cutName(ep, from, to);
      const file = path.join(DIRS.cuts, name);
      if (fs.existsSync(file)) return sendFile(req, res, file, 'audio/mpeg');
      const job = cuts.get(name);
      if (job?.state === 'error') { cuts.delete(name); throw new HttpError(502, job.error); }
      prepareCut(ep, from, to).catch(() => {});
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
      const job = {
        id, state: 'queued', progress: 0, error: null, doc, assets: cleanAssets(b.assets), scale: b.quality === '720' ? 2 / 3 : 1,
        name: `${String(b.name ?? 'klip').slice(0, 80)}.mp4`, by: me.name, createdAt: Date.now(), file: path.join(DIRS.renders, `${id}.mp4`),
      };
      renders.set(id, job); queue.push(job); runNext();
      return json(res, 201, publicJob(job));
    }

    const m = /^\/api\/render\/([a-f0-9]{16})(\/file)?$/.exec(p);
    if (m && req.method === 'GET') {
      const job = renders.get(m[1]);
      if (!job) throw new HttpError(404, 'Render už neexistuje (server sa medzitým reštartoval). Spusti ho znova.');
      if (!m[2]) return json(res, 200, publicJob(job));
      if (job.state !== 'done' || !fs.existsSync(job.file)) throw new HttpError(404, 'Video ešte nie je hotové.');
      return sendFile(req, res, job.file, 'video/mp4', job.name);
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
  for (const dir of [DIRS.cuts, DIRS.renders]) {
    for (const f of fs.readdirSync(dir)) {
      const file = path.join(dir, f);
      try { if (fs.statSync(file).mtimeMs < old) fs.rmSync(file, { force: true }); } catch { /* gone already */ }
    }
  }
  for (const [id, j] of renders) if (j.createdAt < old) renders.delete(id);
  const eps = fs.readdirSync(DIRS.episodes).map((f) => ({ file: path.join(DIRS.episodes, f), at: fs.statSync(path.join(DIRS.episodes, f)).mtimeMs })).sort((a, b) => b.at - a.at);
  for (const e of eps.slice(KEEP_EPISODES)) if (Date.now() - e.at > 600_000) fs.rmSync(e.file, { force: true });
}
sweep();
setInterval(sweep, 3_600_000).unref();
