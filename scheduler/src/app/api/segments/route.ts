import { route, requireUser } from '@/lib/auth';
import { listSegments, saveSegment, type SegmentInput } from '@/lib/segments';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  return Response.json(listSegments());
});

export const POST = route(async (req) => {
  const u = await requireUser(req);
  const id = saveSegment(u, await req.json() as SegmentInput);
  return Response.json(listSegments().find((s) => s.id === id), { status: 201 });
});
