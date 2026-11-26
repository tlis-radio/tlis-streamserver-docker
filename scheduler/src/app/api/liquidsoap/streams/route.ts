// Liquidsoap polls this to start/stop one output per extra stream (the main stream is wired in the script).
import { route, requireLiquidsoap } from '@/lib/auth';
import { listStreams } from '@/lib/streams';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  requireLiquidsoap(req);
  return Response.json(listStreams().filter((s) => !s.isMain).map((s) => ({ name: s.name, title: s.title })));
});
