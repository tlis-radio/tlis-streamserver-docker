// Prepisovňa: GET = the whole screen (archive list, queue, what is being transcribed, speed). ?sync=1 re-reads the CMS.
// POST { action } = play | pause | model | add | remove | reorder | delete | retryFailed | deleteHighlights | reset | vad | speakers (needs "manage all").
import { route, requireUser, HttpError } from '@/lib/auth';
import { MODELS, VAD_MODES, deleteHighlights, deleteTranscript, resetEpisode, dequeue, enqueue, overview, reorder, retryFailed, setSetting, syncIfStale } from '@/lib/transcribe';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  const u = await requireUser(req);
  const p = new URL(req.url).searchParams;
  const syncError = await syncIfStale(u, p.get('sync') === '1');
  // ?light=1: without the list of episodes (the screen refreshes every few seconds and keeps the list it has)
  const { episodes, ...rest } = overview();
  return Response.json({ ...rest, ...(p.get('light') === '1' ? {} : { episodes }), syncError, canControl: u.manageAll });
});

export const POST = route(async (req) => {
  const u = await requireUser(req);
  if (!u.manageAll) throw new HttpError(403, 'Prepisovňu ovláda len ten, kto upravuje všetko.');
  const b = await req.json() as { action: string; episodeId?: string; ids?: string[]; model?: string; vad?: string; on?: boolean; options?: unknown };
  switch (b.action) {
    case 'play': setSetting('transcribe.paused', '0'); break;
    case 'pause': setSetting('transcribe.paused', '1'); break;
    case 'model':
      if (!(MODELS as readonly string[]).includes(String(b.model))) throw new HttpError(400, 'Neznámy model.');
      setSetting('transcribe.model', String(b.model));
      break;
    case 'add': enqueue(u, String(b.episodeId), b.options); break;
    case 'remove': dequeue(String(b.episodeId)); break;
    case 'reorder': reorder((b.ids ?? []).map(String)); break;
    case 'delete': deleteTranscript(String(b.episodeId)); break;
    case 'retryFailed': retryFailed(); break;
    case 'reset': resetEpisode(String(b.episodeId)); break;
    case 'deleteHighlights': deleteHighlights(String(b.episodeId)); break;
    case 'vad':
      if (!(VAD_MODES as readonly string[]).includes(String(b.vad))) throw new HttpError(400, 'Neznámy režim.');
      setSetting('transcribe.vad', String(b.vad));
      break;
    case 'speakers': setSetting('transcribe.speakers', b.on ? '1' : '0'); break;
    default: throw new HttpError(400, 'Neznáma akcia.');
  }
  return Response.json({ ...overview(), syncError: null, canControl: true });
});
