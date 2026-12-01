// A worker reports progress (new sentences), the end, or a failure. The answer: { pause, cancel }.
import { route } from '@/lib/auth';
import { report, requireWorker, type Report } from '@/lib/transcribe';
import { relabelReport, type RelabelReport } from '@/lib/relabel';

export const dynamic = 'force-dynamic';

export const POST = route(async (req) => {
  requireWorker(req);
  const b = await req.json() as Report | RelabelReport;
  return Response.json('relabel' in b && b.relabel ? relabelReport(b) : report(b as Report));
});
