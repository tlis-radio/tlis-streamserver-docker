import { db, schema } from '@/db';
import { route, requireUser, HttpError } from '@/lib/auth';
import { loadSegment, assertCanEdit } from '@/lib/segments';
import { ruleValues, allRules, type RuleInput } from '@/lib/rules';
import { assertCanProgram } from '@/lib/streams';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  return Response.json(allRules());
});

export const POST = route(async (req) => {
  const u = await requireUser(req);
  const v = ruleValues(await req.json() as RuleInput);
  const s = loadSegment(v.segmentId);
  if (s.kind !== 'playlist') throw new HttpError(400, 'Tento blok má jediné pravidlo, vytvára sa v kalendári.');
  if (s.isDefault) throw new HttpError(400, 'Default hrá stále, pravidlá nepotrebuje.');
  assertCanEdit(u, s);
  assertCanProgram(u, v.stream);
  const row = db().insert(schema.rules).values({ ...v, createdBy: u.id, createdAt: Date.now() }).returning().get();
  return Response.json(row, { status: 201 });
});
