// One episode's transcript: sentences with every word timed, and its highlights.
// ?format=json | srt-words | srt-sentences | vtt | txt downloads it as a file.
import { route, requireUser, HttpError } from '@/lib/auth';
import { loadTranscript, nameSpeaker } from '@/lib/transcribe';
import { bumpRevision, fixWord, transcriptHead } from '@/lib/transcriptEdit';
import { requestRelabel } from '@/lib/relabel';
import { FORMATS, exportTranscript, type Format } from '@/lib/subtitles';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (req, { params }: Ctx) => {
  await requireUser(req);
  // ?head=1: just "has it changed" (an open transcript asks every few seconds and reloads when the revision moved)
  if (new URL(req.url).searchParams.get('head') === '1') return Response.json(transcriptHead((await params).id));
  const data = loadTranscript((await params).id);
  const format = new URL(req.url).searchParams.get('format');
  if (!format) return Response.json(data);
  if (!(FORMATS as readonly string[]).includes(format)) throw new HttpError(400, `format: ${FORMATS.join(' | ')}`);
  if (!data.sentences.length) throw new HttpError(404, 'Táto epizóda ešte nemá prepis.');
  const out = exportTranscript(format as Format, data);
  return new Response(out.body, { headers: { 'Content-Type': out.type, 'Content-Disposition': `attachment; filename="tlis-${data.episode.id}.${out.ext}"` } });
});

/** Names a speaker of this episode: { speaker: "S1", name: "Kordo" } (an empty name removes it). */
export const POST = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  const b = await req.json() as { speaker?: string; name?: string; idx?: number; word?: number; text?: string; relabel?: boolean; speakers?: number | null };
  // { relabel: true, speakers: 2 }: who says what is decided again, for that many people (jingles not counted)
  if (b.relabel) {
    if (!u.manageAll) throw new HttpError(403, 'Rečníkov znova triedi len ten, kto upravuje všetko.');
    return Response.json(requestRelabel(u, [(await params).id], b.speakers));
  }
  // { idx, word, text }: the spelling of one word (its time stays)
  if (b.idx !== undefined && b.word !== undefined) return Response.json(fixWord(u, { episodeId: (await params).id, idx: Number(b.idx), word: Number(b.word), text: String(b.text ?? '') }));
  const names = nameSpeaker((await params).id, String(b.speaker ?? ''), String(b.name ?? ''));
  bumpRevision((await params).id);
  return Response.json(names);
});
