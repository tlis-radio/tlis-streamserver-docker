// Admin screen: which Directus roles may use the app, and which may edit everyone's stuff.
import { db, schema } from '@/db';
import { route, requireAdmin, CMS_URL, HttpError } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export const GET = route(async (req) => {
  const u = await requireAdmin(req);
  const r = await fetch(`${CMS_URL}/roles?fields=id,name&limit=-1`, { headers: { Authorization: `Bearer ${u.token}` } });
  if (!r.ok) throw new HttpError(502, 'CMS nevrátil zoznam rolí.');
  const roles = (await r.json()).data as { id: string; name: string }[];
  const saved = new Map(db().select().from(schema.rolePermissions).all().map((p) => [p.roleId, p]));
  return Response.json(roles.map((x) => ({ roleId: x.id, roleName: x.name, allowed: !!saved.get(x.id)?.allowed, manageAll: !!saved.get(x.id)?.manageAll })));
});

export const PUT = route(async (req) => {
  await requireAdmin(req);
  const list = await req.json() as { roleId: string; roleName: string; allowed: boolean; manageAll: boolean }[];
  const d = db();
  d.transaction((tx) => {
    for (const p of list) {
      const v = { roleName: String(p.roleName), allowed: !!p.allowed, manageAll: !!p.allowed && !!p.manageAll };
      tx.insert(schema.rolePermissions).values({ roleId: String(p.roleId), ...v })
        .onConflictDoUpdate({ target: schema.rolePermissions.roleId, set: v }).run();
    }
  });
  return new Response(null, { status: 204 });
});
