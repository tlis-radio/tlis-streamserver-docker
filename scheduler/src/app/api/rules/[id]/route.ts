import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { route, requireUser, HttpError } from '@/lib/auth';
import { loadSegment, assertCanEdit } from '@/lib/segments';
import { ruleValues, SINGLE_PRIORITY, type RuleInput } from '@/lib/rules';
import { cleanupEpisodes } from '@/lib/blocks';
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
  const s = loadSegment(r.segmentId);
  assertCanEdit(u, s);
  const b = await req.json() as RuleInput & { title?: string; episodeId?: string | null };
  // a single is as long as its file and always on top; only its start (and title, punctuality) can change
  const v = { ...ruleValues({ ...b, segmentId: r.segmentId, ...(s.kind === 'single' && { lengthMin: r.lengthMin }) }), ...(s.kind === 'single' && { priority: SINGLE_PRIORITY }) };
  assertCanProgram(u, r.stream);
  assertCanProgram(u, v.stream);
  if (s.kind !== 'playlist') {
    // a drag in the calendar sends only the time: nothing to change on the block's segment then
    // (an empty .set() makes drizzle throw, which was the 500 on dragging a single / Live block)
    const name = b.title?.trim().slice(0, 60);
    const seg = { ...(name && { name }), ...(s.kind === 'live' && b.episodeId !== undefined && { episodeId: b.episodeId || null }) };
    if (Object.keys(seg).length) db().update(schema.segments).set(seg).where(eq(schema.segments.id, s.id)).run();
    if (name) v.name = name.slice(0, 40);
  }
  return Response.json(db().update(schema.rules).set(v).where(eq(schema.rules.id, r.id)).returning().get());
});

export const DELETE = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  const r = load((await params).id);
  const s = loadSegment(r.segmentId);
  assertCanEdit(u, s);
  assertCanProgram(u, r.stream);
  db().delete(schema.rules).where(eq(schema.rules.id, r.id)).run();
  // a single / Live block is its hidden segment + this one rule: remove both
  if (s.kind !== 'playlist') { db().delete(schema.segments).where(eq(schema.segments.id, s.id)).run(); cleanupEpisodes(); }
  return new Response(null, { status: 204 });
});
