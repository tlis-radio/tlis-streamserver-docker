// One episode's transcript: sentences with every word timed, and its highlights.
// ?format=json | srt-words | srt-sentences | vtt | txt downloads it as a file.
import { route, requireUser, HttpError } from '@/lib/auth';
import { loadTranscript, nameSpeaker } from '@/lib/transcribe';
import { FORMATS, exportTranscript, type Format } from '@/lib/subtitles';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (req, { params }: Ctx) => {
  await requireUser(req);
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
  await requireUser(req);
  const b = await req.json() as { speaker?: string; name?: string };
  return Response.json(nameSpeaker((await params).id, String(b.speaker ?? ''), String(b.name ?? '')));
});
