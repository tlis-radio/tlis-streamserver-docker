// A worker reports progress (new sentences), the end, or a failure. The answer: { pause, cancel }.
import { route } from '@/lib/auth';
import { report, requireWorker, type Report } from '@/lib/transcribe';

export const dynamic = 'force-dynamic';

export const POST = route(async (req) => {
  requireWorker(req);
  return Response.json(report(await req.json() as Report));
});
