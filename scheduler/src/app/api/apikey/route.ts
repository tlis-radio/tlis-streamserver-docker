// The user's single personal API key: see it exists, create/replace it (shown once), revoke it.
// Only from a logged-in browser session, never with an API key itself.
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { route, requireUser, HttpError, API_KEY_PREFIX, hashKey, type User } from '@/lib/auth';

export const dynamic = 'force-dynamic';

async function sessionUser(req: Request): Promise<User> {
  const u = await requireUser(req);
  if (u.viaApiKey) throw new HttpError(403, 'Kľúč sa spravuje len z prihláseného prehliadača.');
  return u;
}

export const GET = route(async (req) => {
  const u = await sessionUser(req);
  const k = db().select().from(schema.apiKeys).where(eq(schema.apiKeys.userId, u.id)).get();
  return Response.json(k ? { prefix: k.prefix, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt } : null);
});

/** Creates a new key (replaces the old one). The response is the only time the full key is visible. */
export const POST = route(async (req) => {
  const u = await sessionUser(req);
  const key = API_KEY_PREFIX + randomBytes(24).toString('base64url');
  const row = { keyHash: hashKey(key), prefix: key.slice(0, 10), createdAt: Date.now(), lastUsedAt: null };
  db().insert(schema.apiKeys).values({ userId: u.id, ...row }).onConflictDoUpdate({ target: schema.apiKeys.userId, set: row }).run();
  return Response.json({ key, prefix: row.prefix, createdAt: row.createdAt });
});

export const DELETE = route(async (req) => {
  const u = await sessionUser(req);
  db().delete(schema.apiKeys).where(eq(schema.apiKeys.userId, u.id)).run();
  return new Response(null, { status: 204 });
});
