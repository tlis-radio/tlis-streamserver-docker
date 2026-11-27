'use client';
import { useEffect, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faPlus, faTrash } from '@fortawesome/free-solid-svg-icons';
import { api, DAYS, hhmm, parseHhmm, type BroadcastWindow } from './api';
import { Checkbox, Segmented, Select, TimeField } from './controls';
import DiagView from './DiagView';
import { toast } from './dialogs';
import { FilterBar } from './dash';
import { useNav } from './nav';

type RolePerm = { roleId: string; roleName: string; allowed: boolean; manageAll: boolean; viewIps: boolean };
type StreamPerm = { name: string; title: string; roleIds: string[] };

type Tab = 'roles' | 'diag';

/** Admin settings, two tabs: permissions (+ broadcast windows) and diagnostics. #/settings/diag opens the second. */
export default function SettingsView() {
  const [tab, setTab] = useState<Tab>(() => (typeof location !== 'undefined' && location.hash.endsWith('/diag') ? 'diag' : 'roles'));
  const pick = (t: Tab) => { setTab(t); history.replaceState(null, '', t === 'diag' ? '#/settings/diag' : '#/settings'); };
  const tabs = <Segmented<Tab> value={tab} onChange={pick} options={[{ value: 'roles', label: 'Oprávnenia' }, { value: 'diag', label: 'Diagnostika' }]} />;
  if (tab === 'diag') return <><FilterBar title="Nastavenia">{tabs}</FilterBar><DiagView /></>;
  return <Permissions tabs={tabs} />;
}

/** Per Directus role: access, edit everything, see IPs, and which mountpoints it may program. Admins always may. */
function Permissions({ tabs }: { tabs: React.ReactNode }) {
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
    <Checkbox checked={on} disabled={disabled} onChange={onChange} />
  );

  return (
    <>
      <FilterBar title="Nastavenia">
        {tabs}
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
      <Windows />
    </>
  );
}

const DAY_NAMES = ['Pondelok', 'Utorok', 'Streda', 'Štvrtok', 'Piatok', 'Sobota', 'Nedeľa'];

/** When the station is authorised to air shows. The calendar tints these hours and flags shows placed outside. */
function Windows() {
  const [list, setList] = useState<BroadcastWindow[] | null>(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { api<BroadcastWindow[]>('/api/windows').then(setList).catch((e) => toast(e.message, 'err')); }, []);
  const set = (i: number, p: Partial<BroadcastWindow>) => { setDirty(true); setList((l) => l!.map((w, j) => (j === i ? { ...w, ...p } : w))); };
  const save = async () => {
    const bad = list!.find((w) => w.endMinute <= w.startMinute);
    if (bad) return toast(`${DAY_NAMES[bad.day - 1]}: koniec musí byť po začiatku.`, 'err');
    try { setList(await api<BroadcastWindow[]>('/api/windows', { method: 'PUT', json: { windows: list } })); setDirty(false); toast('Vysielacie časy uložené.'); }
    catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <div className="card mt-4 max-w-2xl">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="card-title">Povolené vysielacie časy</h2>
          <div className="card-hint">Kedy môžeme vysielať relácie (naživo aj zo záznamu). V kalendári sú tieto časy podfarbené a relácia mimo nich je označená ako nepovolená. Nič sa neblokuje.</div>
        </div>
        <button className="btn-primary py-1.5 text-xs flex-shrink-0" disabled={!dirty} onClick={save}>Uložiť časy</button>
      </div>
      <div className="space-y-2">
        {list?.map((w, i) => (
          <div key={i} className="flex items-center gap-2">
            <Select className="w-40" value={w.day} onChange={(v) => set(i, { day: v })} options={DAY_NAMES.map((d, j) => ({ value: j + 1, label: d, hint: DAYS[j] }))} />
            <TimeField className="w-28" value={hhmm(w.startMinute)} onChange={(v) => set(i, { startMinute: parseHhmm(v) })} />
            <span className="text-xs text-gray-500">do</span>
            <TimeField className="w-28" value={hhmm(w.endMinute % 1440)} onChange={(v) => set(i, { endMinute: parseHhmm(v) || 1440 })} />
            <button className="btn-ghost hover:text-red-400" title="Odobrať" onClick={() => { setDirty(true); setList(list.filter((_, j) => j !== i)); }}><FontAwesomeIcon icon={faTrash} /></button>
          </div>
        ))}
        {list && !list.length && <div className="text-xs text-gray-500">Žiadne časy: kalendár nič neoznačuje.</div>}
        {list && <button className="btn" onClick={() => { setDirty(true); setList([...list, { day: 1, startMinute: 1200, endMinute: 1320 }]); }}><FontAwesomeIcon icon={faPlus} /> Pridať čas</button>}
      </div>
    </div>
  );
}
