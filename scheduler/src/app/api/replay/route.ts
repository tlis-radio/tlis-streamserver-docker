// Záznamy: GET ?day=YYYY-MM-DD&stream=<name> → that day's recordings, what played, and the live sessions.
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { route, requireUser, HttpError } from '@/lib/auth';
import { replayDay } from '@/lib/replay';
import { streamOf } from '@/lib/streams';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  await requireUser(req);
  const url = new URL(req.url);
  const stream = streamOf(url.searchParams.get('stream'));
  const st = db().select().from(schema.streams).where(eq(schema.streams.name, stream)).get();
  if (!st) throw new HttpError(404, 'Mountpoint neexistuje.');
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(url.searchParams.get('day') ?? '');
  const day = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
  day.setHours(0, 0, 0, 0);
  return Response.json(replayDay(stream, day.getTime(), st.isMain));
});
