import { route, requireUser } from '@/lib/auth';
import { streamsFor, createStream } from '@/lib/streams';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  const u = await requireUser(req);
  return Response.json(streamsFor(u));
});

/** { name, title }: a new mountpoint /<name>.mp3 with its own calendar and Default. */
export const POST = route(async (req) => {
  const u = await requireUser(req);
  const { name, title } = await req.json() as { name: string; title?: string };
  return Response.json(createStream(u, String(name ?? ''), String(title ?? name ?? '')), { status: 201 });
});
