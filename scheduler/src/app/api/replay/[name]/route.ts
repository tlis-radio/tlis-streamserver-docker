// One recording, streamed with Range support. Access via the signed URL from GET /api/replay.
import { withDiag } from '@/lib/diag';
import fs from 'node:fs';
import { recordingOk, recordingPath } from '@/lib/replay';
import { serveAudio } from '@/lib/serve';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ name: string }> };

async function get(req: Request, { params }: Ctx) {
  const name = decodeURIComponent((await params).name);
  const url = new URL(req.url);
  const abs = recordingPath(name);
  if (!abs || !recordingOk(name, Number(url.searchParams.get('exp')), url.searchParams.get('sig') ?? '')) return new Response('forbidden', { status: 403 });
  // the current hour is still being written: never cache it
  const growing = fs.existsSync(abs) && Date.now() - fs.statSync(abs).mtimeMs < 60_000;
  // ?download=1 → save as a file instead of playing (the name is already checked against the recording pattern)
  return serveAudio(req, abs, growing ? 'no-store' : 'private, max-age=3600', url.searchParams.has('download') ? name : undefined);
}

export const GET = withDiag(get);
