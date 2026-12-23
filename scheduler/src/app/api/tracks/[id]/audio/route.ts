// Streams a library file for the preview player, with HTTP Range support (seeking). Access via a signed URL.
import { withDiag } from '@/lib/diag';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { db, schema, LIBRARY_DIR } from '@/db';
import { previewOk } from '@/lib/preview';
import { serveAudio } from '@/lib/serve';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

async function get(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const url = new URL(req.url);
  if (!previewOk(id, Number(url.searchParams.get('exp')), url.searchParams.get('sig') ?? '')) return new Response('forbidden', { status: 403 });
  const t = db().select().from(schema.tracks).where(eq(schema.tracks.id, id)).get();
  const abs = t ? path.join(LIBRARY_DIR, t.file) : '';
  if (!t || !abs.startsWith(LIBRARY_DIR + path.sep)) return new Response('not found', { status: 404 });
  // ?download=1 → save as a file named after the track instead of playing
  const name = url.searchParams.has('download') ? `${[t.artist, t.title].filter(Boolean).join(' - ').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')}${path.extname(t.file)}` : undefined;
  return serveAudio(req, abs, undefined, name);
}

export const GET = withDiag(get);
