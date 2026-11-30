// Highlights (the best lines): GET ?episode= lists, POST adds { episodeId, startMs, endMs, text?, kind?, note? },
// PATCH ?id= changes its state / tags (anyone) or kind / note (its author), DELETE ?id= removes your own.
import { route, requireUser } from '@/lib/auth';
import { addHighlight, deleteHighlight, listHighlights, markExtracted, updateHighlight } from '@/lib/transcribe';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  return Response.json(listHighlights(new URL(req.url).searchParams.get('episode') ?? undefined));
});

export const POST = route(async (req) => {
  const u = await requireUser(req);
  const b = await req.json();
  // { episodeId, extracted: true | false } marks the episode as gone through (no highlight is added)
  if (typeof b.extracted === 'boolean') return Response.json(markExtracted(u, String(b.episodeId), b.extracted));
  return Response.json(addHighlight(u, b));
});

/** ?id= with { status?, tags?, kind?, note? } */
export const PATCH = route(async (req) => {
  const u = await requireUser(req);
  return Response.json(updateHighlight(u, Number(new URL(req.url).searchParams.get('id')), await req.json()));
});

export const DELETE = route(async (req) => {
  const u = await requireUser(req);
  deleteHighlight(u, Number(new URL(req.url).searchParams.get('id')));
  return new Response(null, { status: 204 });
});
