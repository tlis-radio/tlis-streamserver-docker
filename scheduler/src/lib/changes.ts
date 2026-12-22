// Live sync between everyone who has the curator open. Every successful write (REST in auth.ts route(), MCP in mcp.ts,
// the age rule in expiry.ts) reports here which part of the data changed; /api/events passes it on to the browsers,
// which load that part again. Works inside one process: all writes happen in the web container.
// Imports only the database side, never auth (auth imports this file).
import { syncFolders } from './folderSync';

export type Topic = 'library' | 'segments' | 'calendar' | 'teasers';
export interface Change { topics: Topic[]; client: string | null }
type Listener = (c: Change) => void;

const g = globalThis as unknown as { __tlisChanges?: Set<Listener> };
const listeners = (g.__tlisChanges ??= new Set());

export function onChange(f: Listener) { listeners.add(f); return () => { listeners.delete(f); }; }

/** `client`: the browser tab that made the change; it reloads by itself. */
export function changed(topics: Topic[], client: string | null = null) {
  if (!topics.length) return;
  const all = new Set(topics);
  if (all.has('library') || all.has('segments')) {
    // the tab that made the change does not know what the linked folders did with it, so that part goes to everyone
    if (syncFolders()) { for (const f of listeners) f({ topics: ['segments'], client: null }); }
  }
  for (const f of listeners) f({ topics: [...all], client });
}

/** Which part of the data a REST path writes to. */
export function topicsOf(pathname: string): Topic[] {
  const p = pathname.replace(/^\/api\//, '').split('/')[0];
  if (p === 'tracks' || p === 'folders') return ['library'];
  if (p === 'segments') return ['segments'];
  if (p === 'rules' || p === 'blocks' || p === 'windows' || p === 'streams') return ['calendar'];
  if (p === 'teasers') return ['teasers'];
  return [];
}
