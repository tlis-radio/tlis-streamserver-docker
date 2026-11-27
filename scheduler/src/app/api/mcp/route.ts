// MCP server (Streamable HTTP transport, stateless JSON responses). Auth: Authorization: Bearer <personal API key>.
// Claude Code: claude mcp add --transport http tlis-curator https://curator.tlis.sk/api/mcp --header "Authorization: Bearer tlk_…"
import { withDiag } from '@/lib/diag';
import { userFromRequest, HttpError, type User } from '@/lib/auth';
import { TOOLS, INSTRUCTIONS, callTool } from '@/lib/mcp';

export const dynamic = 'force-dynamic';

type Rpc = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: Record<string, unknown> };
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

async function handle(u: User, m: Rpc): Promise<unknown | undefined> {
  const ok = (result: unknown) => ({ jsonrpc: '2.0', id: m.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } });
  if (m.id === undefined) return undefined; // notification (e.g. notifications/initialized): nothing to answer
  switch (m.method) {
    case 'initialize': {
      const asked = String(m.params?.protocolVersion ?? '');
      return ok({
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'tlis-curator', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case 'tools/call': {
      const name = String(m.params?.name ?? '');
      try {
        const out = await callTool(u, name, (m.params?.arguments ?? {}) as Record<string, unknown>);
        return ok({ content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] });
      } catch (e) {
        // tool errors go back to the model as a result, so it can correct itself
        const msg = e instanceof HttpError ? e.message : 'internal error';
        if (!(e instanceof HttpError)) console.error('[mcp]', e);
        return ok({ content: [{ type: 'text', text: msg }], isError: true });
      }
    }
    default: return fail(-32601, `method not found: ${m.method}`);
  }
}

async function post(req: Request) {
  const u = await userFromRequest(req);
  if (!u || !u.viaApiKey) {
    return Response.json({ error: 'Pošli osobný API kľúč: Authorization: Bearer tlk_…' }, { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } });
  }
  if (!u.allowed) return Response.json({ error: 'Tvoja rola nemá prístup.' }, { status: 403 });
  let body: Rpc | Rpc[];
  try { body = await req.json(); } catch { return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }, { status: 400 }); }
  const list = Array.isArray(body) ? body : [body];
  const out = (await Promise.all(list.map((m) => handle(u, m)))).filter((x) => x !== undefined);
  if (!out.length) return new Response(null, { status: 202 });
  return Response.json(Array.isArray(body) ? out : out[0]);
}

/** No server-initiated stream: this server only answers requests. */
export function GET() {
  return new Response(null, { status: 405, headers: { Allow: 'POST' } });
}

export const POST = withDiag(post);
