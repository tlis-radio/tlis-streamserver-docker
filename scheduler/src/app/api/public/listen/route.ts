// Public, no login: the website's server reports a listener of the stream (see lib/webListens.ts). ?stream= as in /now.
import { HttpError, route } from '@/lib/auth';
import { streamOf } from '@/lib/streams';
import { EVENTS, report, type WebEvent } from '@/lib/webListens';

export const dynamic = 'force-dynamic';

const DEVICES = ['phone', 'tablet', 'computer'] as const;

export const POST = route(async (req) => {
  const text = await req.text();
  if (text.length > 1000) throw new HttpError(413, 'too big');
  let b: Record<string, unknown>;
  try { b = JSON.parse(text); } catch { throw new HttpError(400, 'bad json'); }
  if (!b || typeof b.session !== 'string' || !/^[0-9a-f]{32}$/.test(b.session)) throw new HttpError(400, 'bad session');
  if (!EVENTS.includes(b.event as WebEvent)) throw new HttpError(400, 'bad event');
  const word = (v: unknown, re: RegExp) => (typeof v === 'string' && re.test(v) ? v : '');
  report(streamOf(new URL(req.url).searchParams.get('stream')), {
    session: b.session, event: b.event as WebEvent, anonymous: b.anonymous !== false,
    site: word(b.site, /^[a-z0-9.:-]{1,60}$/), device: DEVICES.find((x) => x === b.device) ?? 'computer', locale: word(b.locale, /^[a-z]{2,3}$/),
  });
  return Response.json({ ok: true });
});
