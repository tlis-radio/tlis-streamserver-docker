// MCP tools for the Prepisovňa: read and search the transcripts of the archive, and keep the list of highlights
// (the best lines: jokes, punch lines, quotes). Times are milliseconds from the start of the episode's audio.
import { HttpError } from './auth';
import type { Tool } from './mcpStats';
import { HIGHLIGHT_KINDS, HIGHLIGHT_STATES, MODELS, VAD_MODES, enqueueMany, sentenceShapes, addHighlight, deleteHighlight, listHighlights, loadTranscript, markExtracted, overview, searchSentences, updateHighlight } from './transcribe';

const num = { type: 'integer' };
const str = { type: 'string' };
const clock = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

export const TRANSCRIPT_TOOLS: Tool[] = [
  {
    name: 'get_transcription_status',
    description: 'Prepisovňa: how much of the archive is transcribed, the speed (audio seconds per second of work), what is being transcribed now, the queue and the workers.',
    inputSchema: { type: 'object', properties: {} },
    run: () => { const { episodes: _e, ...rest } = overview(); return rest; },
  },
  {
    name: 'list_transcripts',
    description: 'Archive episodes and whether each has a transcript. status: done | running | failed | none. search matches the episode or show title. onlyDone=true lists just the transcribed ones. '
      + 'For each transcript also how it was made (model, vad, speakers) and numbers that show a bad one: speechPct (share of the audio kept as speech), firstSpeechSec (when the first sentence starts: '
      + 'a late start usually means a spoken intro over music was skipped), wordsPerSpeechMin (far below ~100 means missing text, far above ~220 invented text), speakersFound (0 = no speaker detection). '
      + 'Bad ones can be run again with other settings: retranscribe.',
    inputSchema: { type: 'object', properties: { search: str, onlyDone: { type: 'boolean' }, notExtracted: { type: 'boolean' }, limit: num } },
    run: (_u, a) => {
      const q = String(a.search ?? '').toLowerCase();
      const shape = new Map(sentenceShapes().map((x) => [x.episodeId, x]));
      return overview().episodes
        .filter((e) => (!q || `${e.title} ${e.show ?? ''}`.toLowerCase().includes(q)) && (!a.onlyDone || e.transcript?.status === 'done') && (!a.notExtracted || (e.transcript?.status === 'done' && !e.extractedAt)))
        .slice(0, Math.max(1, Math.min(1000, Number(a.limit) || 100)))
        .map((e) => {
          const t = e.transcript, s = shape.get(e.id);
          return {
            episodeId: e.id, title: e.title, show: e.show, date: e.date, durationSec: e.durationSec, status: t?.status ?? 'none', queued: e.queued != null,
            ...(t && {
              model: t.model, vad: t.vad, speakers: t.speakers, words: t.words, speechSec: t.speechSec,
              speechPct: t.durationSec ? Math.round((t.speechSec / t.durationSec) * 100) : null,
              wordsPerSpeechMin: t.speechSec ? Math.round(t.words / (t.speechSec / 60)) : null,
              firstSpeechSec: s ? Math.round(s.firstMs / 1000) : null, sentences: s?.sentences ?? 0, speakersFound: s?.speakers ?? 0, error: t.error,
            }),
            highlights: e.highlights, highlightsExtracted: !!e.extractedAt,
          };
        });
    },
  },
  {
    name: 'retranscribe',
    description: `Put episodes into the transcription queue (again), optionally with their own settings instead of the ones set on the screen: model (${MODELS.join(' | ')}), vad (${VAD_MODES.join(' | ')}: `
      + 'sensitive keeps a voice over a music bed, strict keeps only clean speech, off transcribes everything and is slowest), speakers (true | false). The new transcript replaces the old one when its turn comes; highlights stay. '
      + 'Needs "manage all". Up to 200 episodes per call; the worker does one at a time, so a long list takes hours.',
    inputSchema: {
      type: 'object', required: ['episodeIds'],
      properties: { episodeIds: { type: 'array', items: str }, model: { type: 'string', enum: [...MODELS] }, vad: { type: 'string', enum: [...VAD_MODES] }, speakers: { type: 'boolean' } },
    },
    run: (u, a) => {
      if (!u.manageAll) throw new HttpError(403, 'Only someone who may manage everything can queue transcriptions.');
      if (!Array.isArray(a.episodeIds) || !a.episodeIds.length) throw new HttpError(400, 'episodeIds: a list of episode ids');
      return enqueueMany(u, a.episodeIds.map(String), { model: a.model, vad: a.vad, speakers: a.speakers });
    },
  },
  {
    name: 'get_transcript',
    description: 'The transcript of one episode as sentences: { idx, startMs, endMs, at ("h:mm:ss"), speaker, text }. speaker is a name someone gave, or S1, S2 … (voices in the order they first speak; missing when speaker detection did not run). Long episodes: read in parts with fromMs/toMs. words=true adds every word as [text, startMs, endMs, confidence 0..100]. Much of an episode can be music: those parts have no sentences.',
    inputSchema: { type: 'object', required: ['episodeId'], properties: { episodeId: str, fromMs: num, toMs: num, words: { type: 'boolean' } } },
    run: (_u, a) => {
      const t = loadTranscript(String(a.episodeId), { fromMs: a.fromMs != null ? Number(a.fromMs) : undefined, toMs: a.toMs != null ? Number(a.toMs) : undefined });
      if (!t.transcript) throw new HttpError(404, 'This episode has no transcript yet.');
      return {
        episode: t.episode, transcript: t.transcript,
        highlights: t.highlights.map((h) => ({ id: h.id, startMs: h.startMs, endMs: h.endMs, kind: h.kind, status: h.status, tags: h.tags, text: h.text, note: h.note })),
        sentences: t.sentences.map((s) => ({ idx: s.idx, startMs: s.startMs, endMs: s.endMs, at: clock(s.startMs), ...(s.speaker ? { speaker: t.speakerNames[s.speaker] ?? s.speaker } : {}), text: s.text, ...(a.words ? { words: s.words } : {}) })),
      };
    },
  },
  {
    name: 'search_transcripts',
    description: 'Find sentences in the transcripts that contain every word of the query (case and diacritics ignored, substring match). Optional episodeId limits it to one episode. Use it to locate a line, then get_transcript around its time for context.',
    inputSchema: { type: 'object', required: ['query'], properties: { query: str, episodeId: str, limit: num } },
    run: (_u, a) => searchSentences(String(a.query ?? ''), { episodeId: a.episodeId ? String(a.episodeId) : undefined, limit: Number(a.limit) || 50 })
      .map((s) => ({ ...s, at: clock(s.startMs) })),
  },
  {
    name: 'list_highlights',
    description: `Saved highlights (best lines), newest first, or in time order for one episode. Each has a status: ${HIGHLIGHT_STATES.join(' | ')} (new = just found, approved = worth a clip, used = a clip was made, rejected = not good after all; rejected ones are kept so the same line is not picked again) and free tags. Filters: episodeId, status ("open" = new + approved), kind, tag.`,
    inputSchema: { type: 'object', properties: { episodeId: str, status: { type: 'string', enum: ['open', ...HIGHLIGHT_STATES] }, kind: { type: 'string', enum: [...HIGHLIGHT_KINDS] }, tag: str } },
    run: (_u, a) => listHighlights(a.episodeId ? String(a.episodeId) : undefined)
      .filter((h) => (!a.status || (a.status === 'open' ? h.status === 'new' || h.status === 'approved' : h.status === a.status))
        && (!a.kind || h.kind === a.kind) && (!a.tag || h.tags.includes(String(a.tag).toLowerCase())))
      .map((h) => ({ id: h.id, episodeId: h.episodeId, title: h.title, show: h.show, startMs: h.startMs, endMs: h.endMs, at: clock(h.startMs), kind: h.kind, status: h.status, tags: h.tags, text: h.text, note: h.note, by: h.createdByName })),
  },
  {
    name: 'add_highlight',
    description: `Save a highlight: a time range of an episode worth cutting out. kind: ${HIGHLIGHT_KINDS.join(' | ')} (joke, punch line, quotable line, other moment). Take startMs/endMs from the transcript (start of the first word to the end of the last, include the setup of a joke). text is filled from the transcript when left out; note says why it is good; tags are free labels. It starts as status "new". Check list_highlights for the episode first so nothing is added twice. When you have gone through a whole episode, call mark_highlights_extracted.`,
    inputSchema: { type: 'object', required: ['episodeId', 'startMs', 'endMs'], properties: { episodeId: str, startMs: num, endMs: num, kind: { type: 'string', enum: [...HIGHLIGHT_KINDS] }, text: str, note: str, tags: { type: 'array', items: str } } },
    run: (u, a) => addHighlight(u, a as unknown as Parameters<typeof addHighlight>[1]),
  },
  {
    name: 'update_highlight',
    description: `Change a highlight: status (${HIGHLIGHT_STATES.join(' | ')}) and tags (replaces the list) by anyone; kind and note only by whoever added it. Prefer status "rejected" over deleting.`,
    inputSchema: { type: 'object', required: ['id'], properties: { id: num, status: { type: 'string', enum: [...HIGHLIGHT_STATES] }, tags: { type: 'array', items: str }, kind: { type: 'string', enum: [...HIGHLIGHT_KINDS] }, note: str } },
    run: (u, a) => updateHighlight(u, Number(a.id), a as Parameters<typeof updateHighlight>[2]),
  },
  {
    name: 'mark_highlights_extracted',
    description: 'Mark an episode as gone through for highlights (done=false takes it back), so nobody searches it again. list_transcripts shows it as highlightsExtracted; notExtracted=true there lists the transcribed episodes still to go through.',
    inputSchema: { type: 'object', required: ['episodeId'], properties: { episodeId: str, done: { type: 'boolean' } } },
    run: (u, a) => markExtracted(u, String(a.episodeId), a.done !== false),
  },
  {
    name: 'delete_highlight',
    description: 'Remove a highlight you added (or any, with "manage all").',
    inputSchema: { type: 'object', required: ['id'], properties: { id: num } },
    run: (u, a) => { deleteHighlight(u, Number(a.id)); return { deleted: Number(a.id) }; },
  },
];
