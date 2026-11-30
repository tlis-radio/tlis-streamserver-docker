// The audio of an episode for a worker, proxied from the CMS, so a worker needs to reach nothing but the curator.
import { route } from '@/lib/auth';
import { episodeAudio, requireWorker } from '@/lib/transcribe';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (req, { params }: Ctx) => {
  requireWorker(req);
  return episodeAudio((await params).id);
});
