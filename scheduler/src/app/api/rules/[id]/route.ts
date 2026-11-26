import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { route, requireUser, HttpError } from '@/lib/auth';
import { loadSegment, assertCanEdit } from '@/lib/segments';
import { ruleValues, type RuleInput } from '@/lib/rules';
import { assertCanProgram } from '@/lib/streams';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

function load(id: string) {
  const r = db().select().from(schema.rules).where(eq(schema.rules.id, Number(id))).get();
  if (!r) throw new HttpError(404, 'Pravidlo neexistuje.');
  return r;
}

export const PUT = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  const r = load((await params).id);
  assertCanEdit(u, loadSegment(r.segmentId));
  const v = ruleValues({ ...(await req.json() as RuleInput), segmentId: r.segmentId });
  assertCanProgram(u, r.stream);
  assertCanProgram(u, v.stream);
  return Response.json(db().update(schema.rules).set(v).where(eq(schema.rules.id, r.id)).returning().get());
});

export const DELETE = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  const r = load((await params).id);
  assertCanEdit(u, loadSegment(r.segmentId));
  assertCanProgram(u, r.stream);
  db().delete(schema.rules).where(eq(schema.rules.id, r.id)).run();
  return new Response(null, { status: 204 });
});
