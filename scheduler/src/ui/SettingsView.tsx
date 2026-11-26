'use client';
import { useEffect, useState } from 'react';
import { api } from './api';

type RolePerm = { roleId: string; roleName: string; allowed: boolean; manageAll: boolean };

/** Admins choose which Directus roles may use the app. Directus admins always can. */
export default function SettingsView() {
  const [roles, setRoles] = useState<RolePerm[] | null>(null);
  const [saved, setSaved] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { api<RolePerm[]>('/api/settings/roles').then(setRoles).catch((e) => setErr(e.message)); }, []);

  const set = (i: number, p: Partial<RolePerm>) => {
    setSaved('');
    setRoles((r) => r!.map((x, j) => j === i ? { ...x, ...p, ...(p.allowed === false && { manageAll: false }) } : x));
  };
  const save = async () => {
    try { await api('/api/settings/roles', { method: 'PUT', json: roles }); setSaved('Uložené.'); } catch (e) { setErr((e as Error).message); }
  };

  return (
    <>
      <h1>Nastavenia</h1>
      <p className="sub">Ktoré roly z CMS majú prístup. Admini z CMS majú prístup vždy.</p>
      {err && <p className="err">{err}</p>}
      <div className="card" style={{ maxWidth: 640 }}>
        <table>
          <thead><tr><th>Rola v CMS</th><th>Prístup</th><th>Upravuje všetko</th></tr></thead>
          <tbody>
            {roles?.map((r, i) => (
              <tr key={r.roleId}>
                <td>{r.roleName}</td>
                <td><input type="checkbox" checked={r.allowed} onChange={(e) => set(i, { allowed: e.target.checked })} /></td>
                <td><input type="checkbox" checked={r.manageAll} disabled={!r.allowed} onChange={(e) => set(i, { manageAll: e.target.checked })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">Prístup = nahrávať skladby a spravovať vlastné segmenty. Upravuje všetko = aj cudzie segmenty, pravidlá, skladby a Default.</p>
        <div className="row"><button className="btn primary" onClick={save} disabled={!roles}>Uložiť</button>{saved && <span className="muted small">{saved}</span>}</div>
      </div>
    </>
  );
}
