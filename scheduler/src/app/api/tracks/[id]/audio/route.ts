// Streams a library file for the preview player, with HTTP Range support (seeking). Access via a signed URL.
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { eq } from 'drizzle-orm';
import { db, schema, LIBRARY_DIR } from '@/db';
import { previewOk } from '@/lib/preview';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

const TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
};

export async function GET(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const url = new URL(req.url);
  if (!previewOk(id, Number(url.searchParams.get('exp')), url.searchParams.get('sig') ?? '')) return new Response('forbidden', { status: 403 });
  const t = db().select().from(schema.tracks).where(eq(schema.tracks.id, id)).get();
  const abs = t ? path.join(LIBRARY_DIR, t.file) : '';
  if (!t || !abs.startsWith(LIBRARY_DIR + path.sep) || !fs.existsSync(abs)) return new Response('not found', { status: 404 });

  const size = fs.statSync(abs).size;
  const type = TYPES[path.extname(abs).toLowerCase()] ?? 'application/octet-stream';
  const headers: Record<string, string> = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') ?? '');
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    start = Math.max(0, start); end = Math.min(size - 1, end);
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    const body = Readable.toWeb(fs.createReadStream(abs, { start, end })) as ReadableStream;
    return new Response(body, { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(abs)) as ReadableStream, { headers: { ...headers, 'Content-Length': String(size) } });
}
