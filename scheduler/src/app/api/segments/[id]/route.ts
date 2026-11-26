import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { route, requireUser, HttpError } from '@/lib/auth';
import { listSegments, loadSegment, saveSegment, assertCanEdit, type SegmentInput } from '@/lib/segments';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

export const PUT = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  const s = loadSegment(Number((await params).id));
  assertCanEdit(u, s);
  saveSegment(u, await req.json() as SegmentInput, s.id);
  return Response.json(listSegments().find((x) => x.id === s.id));
});

export const DELETE = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  const s = loadSegment(Number((await params).id));
  if (s.isDefault) throw new HttpError(400, 'Default sa nedá zmazať.');
  assertCanEdit(u, s);
  db().delete(schema.segments).where(eq(schema.segments.id, s.id)).run();
  return new Response(null, { status: 204 });
});
