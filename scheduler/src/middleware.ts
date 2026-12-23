// One image, two containers (SCHEDULER_ROLE):
//   playout: only /api/liquidsoap/* — the next item, cue, played, live, streams. Nothing else runs here, so slow
//            web requests, uploads or statistics can never delay what goes on air.
//   web:     the curator UI, its API, the public "now playing" and the background jobs; no liquidsoap routes.
//   all:     both (default, for `npm run dev`).
// The two share nothing but the SQLite database on the data volume.
import { NextResponse, type NextRequest } from 'next/server';

// /editor/* is only passed on to the editor container (next.config.mjs): the roles below do not concern it, and a
// big upload must not go through here. /api/tracks takes the library uploads: a request that passes a middleware has its
// body copied by Next, and a streamed upload then arrives doubled or without its beginning.
export const config = { runtime: 'nodejs', matcher: ['/((?!editor(?:/|$)|api/tracks$).*)'] };

export function middleware(req: NextRequest) {
  const role = process.env.SCHEDULER_ROLE ?? 'all';
  const playoutPath = req.nextUrl.pathname.startsWith('/api/liquidsoap/');
  if (role === 'playout' && !playoutPath) return new NextResponse('Not here: this is the playout container.', { status: 404 });
  if (role === 'web' && playoutPath) return new NextResponse('Playout runs in its own container.', { status: 404 });
  return NextResponse.next();
}
