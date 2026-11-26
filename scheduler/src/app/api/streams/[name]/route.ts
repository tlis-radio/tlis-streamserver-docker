import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { route, requireUser, HttpError } from '@/lib/auth';
import { deleteStream, getStream } from '@/lib/streams';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ name: string }> };

export const PATCH = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  if (!u.manageAll) throw new HttpError(403, 'Streamy spravujú len správcovia.');
  const s = getStream((await params).name);
  const { title } = await req.json() as { title?: string };
  return Response.json(db().update(schema.streams).set({ title: String(title ?? '').trim().slice(0, 60) || s.title }).where(eq(schema.streams.name, s.name)).returning().get());
});

export const DELETE = route(async (req, { params }: Ctx) => {
  const u = await requireUser(req);
  deleteStream(u, (await params).name);
  return new Response(null, { status: 204 });
});
