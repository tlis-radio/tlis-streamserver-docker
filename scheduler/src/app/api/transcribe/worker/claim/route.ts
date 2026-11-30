// A transcription worker asks for a job. 204 = nothing to do right now (paused, empty queue, or another worker has it).
import { route } from '@/lib/auth';
import { claim, requireWorker } from '@/lib/transcribe';

export const dynamic = 'force-dynamic';

export const POST = route(async (req) => {
  requireWorker(req);
  const b = await req.json().catch(() => ({})) as { worker?: string; device?: string; threads?: number };
  const job = claim(String(b.worker || 'worker'), b);
  return job ? Response.json(job) : new Response(null, { status: 204 });
});
