import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { route, requireUser } from '@/lib/auth';
import { assertCanEditTeaser, loadTeaser, saveTeaser, type TeaserInput } from '@/lib/teasers';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

export const PUT = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  const t = loadTeaser(Number((await params).id));
  assertCanEditTeaser(u, t);
  return Response.json(saveTeaser(u, await req.json() as TeaserInput, t));
});

export const DELETE = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  const t = loadTeaser(Number((await params).id));
  assertCanEditTeaser(u, t);
  db().delete(schema.teasers).where(eq(schema.teasers.id, t.id)).run();
  return new Response(null, { status: 204 });
});
