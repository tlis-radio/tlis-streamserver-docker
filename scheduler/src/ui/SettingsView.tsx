'use client';
import { useEffect, useState } from 'react';
import { api } from './api';
import { FilterBar } from './dash';
import { useNav } from './nav';

type RolePerm = { roleId: string; roleName: string; allowed: boolean; manageAll: boolean; viewIps: boolean };
type StreamPerm = { name: string; title: string; roleIds: string[] };

/** Per Directus role: access, edit everything, see IPs, and which mountpoints it may program. Admins always may. */
export default function SettingsView() {
  const nav = useNav();
  const [roles, setRoles] = useState<RolePerm[] | null>(null);
  const [streams, setStreams] = useState<StreamPerm[]>([]);
  const [saved, setSaved] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    api<{ roles: RolePerm[]; streams: StreamPerm[] }>('/api/settings/roles').then((r) => { setRoles(r.roles); setStreams(r.streams); }).catch((e) => setErr(e.message));
  }, []);

  const setRole = (i: number, p: Partial<RolePerm>) => {
    setSaved('');
    setRoles((r) => r!.map((x, j) => j === i ? { ...x, ...p, ...(p.allowed === false && { manageAll: false, viewIps: false }) } : x));
  };
  const toggleStream = (name: string, roleId: string) => {
    setSaved('');
    setStreams((list) => list.map((s) => s.name !== name ? s : { ...s, roleIds: s.roleIds.includes(roleId) ? s.roleIds.filter((x) => x !== roleId) : [...s.roleIds, roleId] }));
  };
  const save = async () => {
    try { await api('/api/settings/roles', { method: 'PUT', json: { roles, streams } }); setSaved('Uložené.'); await nav.reloadStreams(); }
    catch (e) { setErr((e as Error).message); }
  };

  const Box = ({ on, disabled, onChange }: { on: boolean; disabled?: boolean; onChange: () => void }) => (
    <input type="checkbox" className="accent-red-600 w-4 h-4" checked={on} disabled={disabled} onChange={onChange} />
  );

  return (
    <>
      <FilterBar title="Nastavenia">
        {saved && <span className="text-xs text-gray-400">{saved}</span>}
        <button className="btn-primary py-1.5 text-xs" onClick={save} disabled={!roles}>Uložiť</button>
      </FilterBar>
      {err && <div className="rounded-md bg-red-900/50 p-3 mb-4 text-sm text-red-200">{err}</div>}
      <div className="card overflow-x-auto">
        <h2 className="card-title">Oprávnenia podľa roly v CMS</h2>
        <div className="card-hint">
          <b className="text-gray-300">Prístup</b> = nahrávať, spravovať vlastné segmenty. <b className="text-gray-300">Upravuje všetko</b> = aj cudzie segmenty, skladby,
          Defaulty a mountpointy. <b className="text-gray-300">Vidí IP</b> = plné IP adresy poslucháčov (ostatní vidia 1.2.3.x).
          Stĺpce mountpointov = kto na ňom môže plánovať a meniť jeho Default; keď nie je zaškrtnutá žiadna rola, plánovať môže každý s prístupom
          a Default menia len správcovia. Admini z CMS môžu všetko.
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Rola</th><th className="text-center w-20">Prístup</th><th className="text-center w-28">Upravuje všetko</th><th className="text-center w-20">Vidí IP</th>
              {streams.map((s) => <th key={s.name} className="text-center whitespace-nowrap border-l border-gray-700">/{s.name}.mp3</th>)}
            </tr>
          </thead>
          <tbody>
            {roles?.map((r, i) => (
              <tr key={r.roleId}>
                <td className="text-white">{r.roleName}</td>
                <td className="text-center"><Box on={r.allowed} onChange={() => setRole(i, { allowed: !r.allowed })} /></td>
                <td className="text-center"><Box on={r.manageAll} disabled={!r.allowed} onChange={() => setRole(i, { manageAll: !r.manageAll })} /></td>
                <td className="text-center"><Box on={r.viewIps} disabled={!r.allowed} onChange={() => setRole(i, { viewIps: !r.viewIps })} /></td>
                {streams.map((s) => (
                  <td key={s.name} className="text-center border-l border-gray-700/50">
                    <Box on={r.manageAll || s.roleIds.includes(r.roleId)} disabled={!r.allowed || r.manageAll} onChange={() => toggleStream(s.name, r.roleId)} />
                  </td>
                ))}
              </tr>
            ))}
            {roles && streams.length > 0 && (
              <tr>
                <td className="text-xs text-gray-500" colSpan={4}>Režim mountpointu</td>
                {streams.map((s) => <td key={s.name} className="text-center text-[11px] text-gray-400 border-l border-gray-700/50">{s.roleIds.length ? 'len vybrané roly' : 'otvorený'}</td>)}
              </tr>
            )}
          </tbody>
        </table>
        {!roles && !err && <div className="empty">Načítavam roly…</div>}
      </div>
    </>
  );
}
