// Login goes through the TLIS CMS (Directus), same as cms-web and Radio Ralley. The browser keeps the CMS token and
// sends it as `Authorization: Bearer`; every API call validates it against Directus /users/me (cached briefly).
// Access: Directus admins always; other roles only if an admin allowed them on the settings screen.
// Agents and scripts can instead send a personal API key (tlk_…), see app/api/apikey and app/api/mcp.
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { changed, topicsOf } from './changes';
import { diagFetch, noteError, noteUser, withDiag } from './diag';

export const CMS_URL = process.env.CMS_URL ?? 'https://cms.tlis.sk';

export interface User {
  id: string; name: string; email: string | null;
  roleId: string | null; roleName: string | null;
  admin: boolean; allowed: boolean; manageAll: boolean;
  viewIps: boolean; // sees full listener IPs
  token: string; // the Directus token ('' when the request came with an API key)
  viaApiKey: boolean;
}

type Policy = { policy?: { admin_access?: boolean } | null };
interface DirectusMe {
  id: string; first_name: string | null; last_name: string | null; email: string | null;
  role: { id: string; name: string; policies?: Policy[] } | null;
  policies?: Policy[];
}

const cache = new Map<string, { at: number; me: DirectusMe }>();
const TTL = 60_000;

async function fetchMe(token: string): Promise<DirectusMe | null> {
  const hit = cache.get(token);
  if (hit && Date.now() - hit.at < TTL) return hit.me;
  const get = (fields: string) => diagFetch('cms', `${CMS_URL}/users/me?fields=${fields}`, { headers: { Authorization: `Bearer ${token}` } });
  // Directus 11 keeps admin_access on policies; fall back to the plain fields if the token can't read them.
  let r = await get('id,first_name,last_name,email,role.id,role.name,role.policies.policy.admin_access,policies.policy.admin_access');
  if (r.status === 403) r = await get('id,first_name,last_name,email,role.id,role.name');
  if (!r.ok) return null;
  const me = (await r.json()).data as DirectusMe;
  cache.set(token, { at: Date.now(), me });
  return me;
}

export const API_KEY_PREFIX = 'tlk_';
export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

/** A personal API key acts as its owner, with the owner's current role permissions (checked on every call). */
function userFromApiKey(key: string): User | null {
  const d = db();
  const k = d.select().from(schema.apiKeys).where(eq(schema.apiKeys.keyHash, hashKey(key))).get();
  if (!k) return null;
  const u = d.select().from(schema.users).where(eq(schema.users.id, k.userId)).get();
  if (!u) return null;
  d.update(schema.apiKeys).set({ lastUsedAt: Date.now() }).where(eq(schema.apiKeys.userId, u.id)).run();
  const perm = u.roleId ? d.select().from(schema.rolePermissions).where(eq(schema.rolePermissions.roleId, u.roleId)).get() : undefined;
  return {
    id: u.id, name: u.name, email: u.email, roleId: u.roleId, roleName: perm?.roleName ?? null, token: '', viaApiKey: true,
    admin: u.isAdmin, allowed: u.isAdmin || !!perm?.allowed, manageAll: u.isAdmin || !!perm?.manageAll, viewIps: u.isAdmin || !!perm?.viewIps,
  };
}

export async function userFromRequest(req: Request): Promise<User | null> {
  const u = await resolveUser(req);
  if (u) noteUser(u.name, u.viaApiKey);
  return u;
}

async function resolveUser(req: Request): Promise<User | null> {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!token) return null;
  if (token.startsWith(API_KEY_PREFIX)) return userFromApiKey(token);
  const me = await fetchMe(token);
  if (!me) return null;
  const policies = [...(me.policies ?? []), ...(me.role?.policies ?? [])];
  const admin = policies.some((p) => p.policy?.admin_access);
  const name = [me.first_name, me.last_name].filter(Boolean).join(' ') || me.email || me.id;
  const d = db();
  const row = { name, email: me.email, roleId: me.role?.id ?? null, isAdmin: admin, lastSeen: Date.now() };
  d.insert(schema.users).values({ id: me.id, ...row }).onConflictDoUpdate({ target: schema.users.id, set: row }).run();
  const perm = me.role ? d.select().from(schema.rolePermissions).where(eq(schema.rolePermissions.roleId, me.role.id)).get() : undefined;
  return {
    id: me.id, name, email: me.email, roleId: me.role?.id ?? null, roleName: me.role?.name ?? null, token, viaApiKey: false,
    admin, allowed: admin || !!perm?.allowed, manageAll: admin || !!perm?.manageAll, viewIps: admin || !!perm?.viewIps,
  };
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Logged in and allowed to use the app, or throws 401/403. */
export async function requireUser(req: Request): Promise<User> {
  const u = await userFromRequest(req);
  if (!u) throw new HttpError(401, 'Neprihlásený.');
  if (!u.allowed) throw new HttpError(403, 'Tvoja rola nemá prístup. Požiadaj admina.');
  return u;
}

export async function requireAdmin(req: Request): Promise<User> {
  const u = await requireUser(req);
  if (!u.admin) throw new HttpError(403, 'Len pre adminov.');
  return u;
}

/** Owner of the thing, or someone who may manage everything. */
export function canEdit(u: User, ownerId: string | null): boolean {
  return u.manageAll || ownerId === u.id;
}

/** Wraps a route handler: turns HttpError into a JSON response, counts the request for diagnostics. */
export function route<A extends unknown[]>(fn: (req: Request, ...a: A) => Promise<Response>) {
  return withDiag(async (req: Request, ...a: A): Promise<Response> => {
    try {
      const res = await fn(req, ...a);
      // live sync: everyone else's screen loads the changed part again (changes.ts)
      if (req.method !== 'GET' && res.ok) changed(topicsOf(new URL(req.url).pathname), req.headers.get('x-client'));
      return res;
    } catch (e) {
      noteError((e as Error).message, e instanceof HttpError ? undefined : (e as Error).stack);
      if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status });
      console.error(e);
      return Response.json({ error: 'Chyba servera.' }, { status: 500 });
    }
  });
}

/** Liquidsoap calls the internal endpoints with a shared token (SCHEDULER_TOKEN). */
export function requireLiquidsoap(req: Request) {
  const want = process.env.SCHEDULER_TOKEN;
  const got = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!want || got !== want) throw new HttpError(401, 'bad token');
}
