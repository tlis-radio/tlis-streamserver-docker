// Admin screen: per Directus role, access / edit everything / see listener IPs, and which mountpoints it may program.
import { diagFetch } from '@/lib/diag';
import { db, schema } from '@/db';
import { route, requireAdmin, CMS_URL, HttpError } from '@/lib/auth';
import { listStreams, setStreamRoles, streamRoleMap } from '@/lib/streams';

export const dynamic = 'force-dynamic';

type RolePerm = { roleId: string; roleName: string; allowed: boolean; manageAll: boolean; viewIps: boolean };

export const GET = route(async (req) => {
  const u = await requireAdmin(req);
  if (u.viaApiKey) throw new HttpError(403, 'Nastavenia len z prihláseného prehliadača.');
  const r = await diagFetch('cms', `${CMS_URL}/roles?fields=id,name&limit=-1`, { headers: { Authorization: `Bearer ${u.token}` } });
  if (!r.ok) throw new HttpError(502, 'CMS nevrátil zoznam rolí.');
  const roles = (await r.json()).data as { id: string; name: string }[];
  const saved = new Map(db().select().from(schema.rolePermissions).all().map((p) => [p.roleId, p]));
  const map = streamRoleMap();
  return Response.json({
    roles: roles.map((x): RolePerm => ({
      roleId: x.id, roleName: x.name,
      allowed: !!saved.get(x.id)?.allowed, manageAll: !!saved.get(x.id)?.manageAll, viewIps: !!saved.get(x.id)?.viewIps,
    })),
    streams: listStreams().map((s) => ({ name: s.name, title: s.title, roleIds: map.get(s.name) ?? [] })),
  });
});

export const PUT = route(async (req) => {
  await requireAdmin(req);
  const body = await req.json() as { roles: RolePerm[]; streams?: { name: string; roleIds: string[] }[] };
  db().transaction((tx) => {
    for (const p of body.roles ?? []) {
      const v = { roleName: String(p.roleName), allowed: !!p.allowed, manageAll: !!p.allowed && !!p.manageAll, viewIps: !!p.allowed && !!p.viewIps };
      tx.insert(schema.rolePermissions).values({ roleId: String(p.roleId), ...v })
        .onConflictDoUpdate({ target: schema.rolePermissions.roleId, set: v }).run();
    }
  });
  const known = new Set(listStreams().map((s) => s.name));
  for (const s of body.streams ?? []) if (known.has(s.name)) setStreamRoles(s.name, (s.roleIds ?? []).map(String));
  return new Response(null, { status: 204 });
});
