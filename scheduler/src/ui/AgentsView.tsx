'use client';
import { useEffect, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCopy, faCheck, faKey, faTrash } from '@fortawesome/free-solid-svg-icons';
import { api, type Me } from './api';
import { confirmDialog } from './dialogs';
import { FilterBar } from './kit';

type KeyInfo = { prefix: string; createdAt: number; lastUsedAt: number | null } | null;

/** One personal API key per user + how to connect an agent to the MCP endpoint. */
export default function AgentsView({ me }: { me: Me }) {
  const [info, setInfo] = useState<KeyInfo | undefined>(undefined);
  const [fresh, setFresh] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const url = `${origin}/api/mcp`;
  const key = fresh ?? 'tlk_TVOJ_KLUC';

  useEffect(() => { api<KeyInfo>('/api/apikey').then(setInfo).catch((e) => setErr(e.message)); }, []);

  const create = async () => {
    if (info && !await confirmDialog({ title: 'Vytvoriť nový kľúč?', text: 'Starý kľúč prestane fungovať.', confirmLabel: 'Vytvoriť' })) return;
    try { const r = await api<{ key: string; prefix: string; createdAt: number }>('/api/apikey', { method: 'POST' }); setFresh(r.key); setInfo({ prefix: r.prefix, createdAt: r.createdAt, lastUsedAt: null }); }
    catch (e) { setErr((e as Error).message); }
  };
  const revoke = async () => {
    if (!await confirmDialog({ title: 'Zrušiť kľúč?', text: 'Pripojení agenti stratia prístup.', confirmLabel: 'Zrušiť kľúč', danger: true })) return;
    await api('/api/apikey', { method: 'DELETE' }); setInfo(null); setFresh(null);
  };

  const claudeCode = `claude mcp add --transport http tlis-curator ${url} --header "Authorization: Bearer ${key}"`;
  const json = JSON.stringify({ mcpServers: { 'tlis-curator': { type: 'http', url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2);

  return (
    <>
      <FilterBar title="Agenti (MCP)" />
      {err && <div className="bg-red-900/50 px-3 py-2 text-sm text-red-200 border-b border-gray-700">{err}</div>}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="card">
          <h2 className="card-title">Tvoj API kľúč</h2>
          <div className="card-hint">
            Jeden kľúč na účet. Agent s ním vidí všetko, čo vidíš ty ({me.roleName ?? 'tvoja rola'}{me.manageAll ? ', upravuje všetko' : ''}),
            spravuje tvoje segmenty a pravidlá a číta štatistiky. Keď ti admin vezme prístup, kľúč prestane fungovať.
          </div>
          {info === undefined ? <div className="empty">Načítavam…</div> : (
            <>
              {info && (
                <div className="flex items-center justify-between gap-3 p-2.5 bg-gray-700 rounded-lg mb-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <FontAwesomeIcon icon={faKey} className="text-gray-400" />
                    <div className="min-w-0">
                      <div className="text-sm font-mono text-white">{info.prefix}…</div>
                      <div className="text-xs text-gray-400">
                        vytvorený {new Date(info.createdAt).toLocaleDateString('sk-SK')} · {info.lastUsedAt ? `naposledy ${new Date(info.lastUsedAt).toLocaleString('sk-SK')}` : 'zatiaľ nepoužitý'}
                      </div>
                    </div>
                  </div>
                  <button className="btn-ghost hover:text-red-400" onClick={revoke}><FontAwesomeIcon icon={faTrash} /> Zrušiť</button>
                </div>
              )}
              {fresh && (
                <div className="rounded-md bg-gray-900 border border-red-500/50 p-3 mb-3">
                  <div className="text-xs text-red-300 mb-2">Skopíruj si ho teraz, znova sa už nezobrazí.</div>
                  <Copy text={fresh} mono />
                </div>
              )}
              <button className="btn-primary py-1.5 text-xs" onClick={create}><FontAwesomeIcon icon={faKey} /> {info ? 'Vytvoriť nový kľúč' : 'Vytvoriť kľúč'}</button>
            </>
          )}
        </div>

        <div className="card">
          <h2 className="card-title">Pripojenie agenta</h2>
          <div className="card-hint">MCP server (HTTP) na adrese <span className="font-mono text-gray-300">{url}</span>.</div>
          <div className="text-xs font-semibold text-white mb-1.5">Claude Code</div>
          <Copy text={claudeCode} mono />
          <div className="text-xs font-semibold text-white mt-3 mb-1.5">Iný klient (JSON)</div>
          <Copy text={json} mono block />
          <div className="text-xs text-gray-400 mt-3">
            Nástroje: whoami, list_streams, get_status, list_segments, get_segment, list_tracks, update_track, create/update/delete_segment,
            list/create/update/delete_rule, get_calendar, get_listener_stats. Súbory agent nahrá cez POST /api/tracks s tým istým kľúčom.
          </div>
        </div>
      </div>
    </>
  );
}

function Copy({ text, mono, block }: { text: string; mono?: boolean; block?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <div className="relative group">
      <pre className={`bg-gray-900 rounded-md p-3 pr-10 text-xs text-gray-200 overflow-x-auto ${mono ? 'font-mono' : ''} ${block ? 'whitespace-pre' : 'whitespace-pre-wrap break-all'}`}>{text}</pre>
      <button className="absolute top-2 right-2 btn-ghost" title="Kopírovať"
        onClick={() => { navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}>
        <FontAwesomeIcon icon={done ? faCheck : faCopy} />
      </button>
    </div>
  );
}
