// One image, two containers (SCHEDULER_ROLE):
//   playout: only /api/liquidsoap/* — the next item, cue, played, live, streams. Nothing else runs here, so slow
//            web requests, uploads or statistics can never delay what goes on air.
//   web:     the curator UI, its API, the public "now playing" and the background jobs; no liquidsoap routes.
//   all:     both (default, for `npm run dev`).
// The two share nothing but the SQLite database on the data volume.
import { NextResponse, type NextRequest } from 'next/server';

export const config = { runtime: 'nodejs' };

export function middleware(req: NextRequest) {
  const role = process.env.SCHEDULER_ROLE ?? 'all';
  const playoutPath = req.nextUrl.pathname.startsWith('/api/liquidsoap/');
  if (role === 'playout' && !playoutPath) return new NextResponse('Not here: this is the playout container.', { status: 404 });
  if (role === 'web' && playoutPath) return new NextResponse('Playout runs in its own container.', { status: 404 });
  return NextResponse.next();
}
