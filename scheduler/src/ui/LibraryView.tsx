'use client';
// Library as a file browser: folder tree, path breadcrumbs, subfolders + tracks of the current folder,
// genre and tags per track, drag rows onto a folder to move them, drop files to upload into the current folder.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faUpload, faTrash, faRightLeft, faFolder, faFolderOpen, faFolderPlus, faPen, faXmark, faTag, faMagnifyingGlass, faChevronRight, faChevronDown, faMusic,
} from '@fortawesome/free-solid-svg-icons';
import { api, dur, type Folder, type Me, type Track } from './api';
import { FilterBar, type Crumb } from './dash';
import { DropTarget, DropZone, UploadProgress, usePreventWindowDrop, useUploader } from './upload';
import { PlayButton, PreviewBar } from './preview';

const DRAG = 'application/x-tlis-tracks';
const parent = (p: string) => p.split('/').slice(0, -1).join('/');
const base = (p: string) => p.split('/').pop() ?? p;
const join = (a: string, b: string) => [a, b].filter(Boolean).join('/');

export default function LibraryView({ me }: { me: Me }) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [dir, setDir] = useState('');
  const [kind, setKind] = useState<'all' | 'song' | 'jingle'>('all');
  const [q, setQ] = useState('');
  const [genre, setGenre] = useState('');
  const [tag, setTag] = useState('');
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [err, setErr] = useState('');
  const up = useUploader();
  usePreventWindowDrop();

  const load = useCallback(async () => {
    try {
      const [t, f] = await Promise.all([api<Track[]>('/api/tracks'), api<Folder[]>('/api/folders')]);
      setTracks(t); setFolders(f);
    } catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => setSel(new Set()), [dir]);

  const genres = useMemo(() => [...new Set(tracks.map((t) => t.genre).filter((g): g is string => !!g))].sort(), [tracks]);
  const allTags = useMemo(() => [...new Set(tracks.flatMap((t) => t.tags))].sort(), [tracks]);
  const searching = !!(q || genre || tag);
  const f = q.toLowerCase();
  const shown = tracks.filter((t) => (kind === 'all' || t.kind === kind)
    && (searching ? true : t.folder === dir)
    && (!f || `${t.title} ${t.artist ?? ''} ${t.folder}`.toLowerCase().includes(f))
    && (!genre || t.genre === genre) && (!tag || t.tags.includes(tag)));
  const subfolders = searching ? [] : folders.filter((x) => parent(x.path) === dir && x.path !== '');
  const mine = (t: Track) => me.manageAll || t.uploadedBy === me.id;

  const run = async (p: Promise<unknown>) => { try { setErr(''); await p; } catch (e) { setErr((e as Error).message); } await load(); };
  const patch = (t: Track, body: Partial<Track>) => run(api(`/api/tracks/${t.id}`, { method: 'PATCH', json: body }));
  const bulk = (body: Record<string, unknown>) => run(api('/api/tracks/bulk', { method: 'POST', json: { ids: [...sel], ...body } }).then(() => setSel(new Set())));
  const move = (ids: number[], folder: string) => run(api('/api/tracks/bulk', { method: 'POST', json: { ids, folder } }));
  const upload = async (files: File[]) => { if (files.length) { await up.upload(files, kind === 'jingle' ? 'jingle' : 'song', dir); load(); } };
  const newFolder = () => { const n = prompt(`Nový priečinok v „${dir || 'Knižnica'}“:`); if (n?.trim()) run(api('/api/folders', { method: 'POST', json: { path: join(dir, n) } })); };
  const renameFolder = (path: string) => {
    const n = prompt('Nový názov alebo celá cesta (napr. Kordo/Chill):', path);
    if (n?.trim() && n !== path) run(api('/api/folders', { method: 'PATCH', json: { from: path, to: n.includes('/') ? n : join(parent(path), n) } }));
  };
  const deleteFolder = (path: string) => { if (confirm(`Zmazať prázdny priečinok „${path}“?`)) run(api(`/api/folders?path=${encodeURIComponent(path)}`, { method: 'DELETE' })); };

  const crumbs: Crumb[] = [{ label: 'Knižnica', go: () => setDir('') }, ...(dir ? dir.split('/').map((p, i, a) => ({ label: p, go: () => setDir(a.slice(0, i + 1).join('/')) })) : [])];
  const allSel = shown.length > 0 && shown.every((t) => sel.has(t.id));

  return (
    <DropZone onFiles={upload} label={`Pusti sem súbory, nahrajú sa do „${dir || 'Knižnica'}“`} className="min-h-[calc(100vh-2rem)]">
      <FilterBar crumbs={searching ? [{ label: 'Knižnica', go: () => { setQ(''); setGenre(''); setTag(''); } }, { label: 'Hľadanie' }] : crumbs}>
        <div className="relative">
          <FontAwesomeIcon icon={faMagnifyingGlass} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500 text-[11px]" />
          <input className="input py-1.5 pl-7 text-xs w-44" placeholder="Hľadať všade…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <button className="btn" onClick={newFolder}><FontAwesomeIcon icon={faFolderPlus} /> Priečinok</button>
        <label className="btn-primary py-1.5 text-xs">
          <FontAwesomeIcon icon={faUpload} /> Nahrať
          <input type="file" accept="audio/*" multiple hidden onChange={(e) => { upload([...(e.target.files ?? [])]); e.target.value = ''; }} />
        </label>
      </FilterBar>
      {err && <div className="rounded-md bg-red-900/50 p-3 mb-4 text-sm text-red-200">{err}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-4 items-start">
        <div className="card p-2 lg:sticky lg:top-16">
          <Tree folders={folders} dir={searching ? null : dir} open={(p) => { setQ(''); setGenre(''); setTag(''); setDir(p); }} onDropTracks={move} total={tracks.length} />
        </div>

        <div className="space-y-4 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {(['all', 'song', 'jingle'] as const).map((k) => (
              <button key={k} className={kind === k ? 'pill-on' : 'pill'} onClick={() => setKind(k)}>{k === 'all' ? 'Všetko' : k === 'song' ? 'Skladby' : 'Jingle'}</button>
            ))}
            <select className="input py-1.5 text-xs" value={genre} onChange={(e) => setGenre(e.target.value)}>
              <option value="">Žáner: všetky</option>
              {genres.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
            {allTags.length > 0 && (
              <select className="input py-1.5 text-xs" value={tag} onChange={(e) => setTag(e.target.value)}>
                <option value="">Tag: všetky</option>
                {allTags.map((g) => <option key={g} value={g}>#{g}</option>)}
              </select>
            )}
            {up.busy && <span className="text-xs text-gray-400 ml-auto">Nahrávam…</span>}
          </div>
          <UploadProgress items={up.items} />

          {subfolders.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2">
              {subfolders.map((x) => (
                <FolderTile key={x.path} folder={x} canEdit={me.manageAll || x.createdBy === me.id}
                  onOpen={() => setDir(x.path)} onRename={() => renameFolder(x.path)} onDelete={() => deleteFolder(x.path)} onDropTracks={(ids) => move(ids, x.path)} />
              ))}
            </div>
          )}

          {sel.size > 0 && (
            <div className="sticky top-14 z-10 card py-2.5 flex flex-wrap items-center gap-2 ring-1 ring-red-500/50">
              <span className="text-xs text-white font-semibold mr-1">{sel.size} vybraných</span>
              <select className="input py-1 text-xs" value="" onChange={(e) => e.target.value !== '' && bulk({ folder: e.target.value === '/' ? '' : e.target.value })}>
                <option value="">Presunúť do…</option>
                <option value="/">Knižnica (koreň)</option>
                {folders.map((x) => <option key={x.path} value={x.path}>{x.path}</option>)}
              </select>
              <button className="btn" onClick={() => { const g = prompt('Žáner pre vybrané skladby (prázdne = zmazať):'); if (g !== null) bulk({ genre: g }); }}>Žáner</button>
              <button className="btn" onClick={() => { const t = prompt('Pridať tagy (oddelené čiarkou):'); if (t) bulk({ addTags: t.split(',') }); }}><FontAwesomeIcon icon={faTag} /> Tag</button>
              <button className="btn" onClick={() => bulk({ kind: 'jingle' })}>→ Jingle</button>
              <button className="btn" onClick={() => bulk({ kind: 'song' })}>→ Skladba</button>
              <span className="flex-1" />
              <button className="btn-ghost hover:text-red-400" onClick={() => confirm(`Zmazať ${sel.size} skladieb aj zo segmentov?`) && bulk({ delete: true })}><FontAwesomeIcon icon={faTrash} /> Zmazať</button>
              <button className="btn-ghost" onClick={() => setSel(new Set())}><FontAwesomeIcon icon={faXmark} /></button>
            </div>
          )}

          <div className="card">
            {shown.length ? (
              <table className="table">
                <thead>
                  <tr>
                    <th className="w-6"><input type="checkbox" className="accent-red-600" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(shown.map((t) => t.id)))} /></th>
                    <th className="w-9" /><th>Názov / interpret</th><th className="w-36">Žáner</th><th>Tagy</th>
                    {searching && <th>Priečinok</th>}<th className="w-16">Dĺžka</th><th className="w-20" />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((t) => (
                    <tr key={t.id} draggable={mine(t)} className={sel.has(t.id) ? 'bg-red-500/5' : ''}
                      onDragStart={(e) => { const ids = sel.has(t.id) ? [...sel] : [t.id]; e.dataTransfer.setData(DRAG, JSON.stringify(ids)); e.dataTransfer.effectAllowed = 'move'; }}>
                      <td><input type="checkbox" className="accent-red-600" checked={sel.has(t.id)} onChange={() => { const n = new Set(sel); n.has(t.id) ? n.delete(t.id) : n.add(t.id); setSel(n); }} /></td>
                      <td><PlayButton track={t} /></td>
                      <td className="min-w-[200px]">
                        <div className="flex items-center gap-1.5">
                          {t.kind === 'jingle' && <span className="badge">jingle</span>}
                          {mine(t) ? <Inline value={t.title} className="font-medium text-white" onSave={(v) => patch(t, { title: v })} /> : <span className="text-white">{t.title}</span>}
                        </div>
                        {mine(t) ? <Inline value={t.artist ?? ''} placeholder="interpret" className="text-xs text-gray-400" onSave={(v) => patch(t, { artist: v || null })} />
                          : <div className="text-xs text-gray-400 px-1">{t.artist}</div>}
                        <PreviewBar track={t} />
                      </td>
                      <td>{mine(t)
                        ? <Inline value={t.genre ?? ''} placeholder="žáner" list="tlis-genres" className="text-xs" onSave={(v) => patch(t, { genre: v || null })} />
                        : <span className="text-xs text-gray-300">{t.genre}</span>}</td>
                      <td><Tags tags={t.tags} editable={mine(t)} onChange={(tags) => patch(t, { tags })} onPick={setTag} /></td>
                      {searching && <td><button className="text-xs text-gray-400 hover:text-white" onClick={() => { setQ(''); setGenre(''); setTag(''); setDir(t.folder); }}>{t.folder || 'Knižnica'}</button></td>}
                      <td className="text-gray-400 text-xs">{dur(t.durationSec)}</td>
                      <td className="text-right whitespace-nowrap">{mine(t) && <>
                        <button className="btn-ghost" title={t.kind === 'song' ? 'Zmeniť na jingle' : 'Zmeniť na skladbu'} onClick={() => patch(t, { kind: t.kind === 'song' ? 'jingle' : 'song' })}><FontAwesomeIcon icon={faRightLeft} /></button>
                        <button className="btn-ghost hover:text-red-400" title="Zmazať" onClick={() => confirm(`Zmazať „${t.title}“? Zmizne aj zo všetkých segmentov.`) && run(api(`/api/tracks/${t.id}`, { method: 'DELETE' }))}><FontAwesomeIcon icon={faTrash} /></button>
                      </>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : searching ? <div className="empty">Nič sa nenašlo.</div>
              : <DropTarget label={`Pusti sem súbory alebo klikni`} hint={`nahrajú sa do „${dir || 'Knižnica'}“ · mp3, flac, ogg, opus, wav, m4a, aac`} onFiles={upload} />}
            <datalist id="tlis-genres">{genres.map((g) => <option key={g} value={g} />)}</datalist>
          </div>
          <p className="text-[11px] text-gray-500">Skladby presunieš potiahnutím na priečinok vľavo alebo na dlaždicu priečinka. Súbory pustené na stránku sa nahrajú do aktuálneho priečinka.</p>
        </div>
      </div>
    </DropZone>
  );
}

/** Accepts dragged track rows. */
function useTrackDrop(onDropTracks: (ids: number[]) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e: React.DragEvent) => { if ([...e.dataTransfer.types].includes(DRAG)) { e.preventDefault(); setOver(true); } },
      onDragLeave: () => setOver(false),
      onDrop: (e: React.DragEvent) => { const d = e.dataTransfer.getData(DRAG); setOver(false); if (d) { e.preventDefault(); onDropTracks(JSON.parse(d)); } },
    },
  };
}

function Tree({ folders, dir, open, onDropTracks, total }: { folders: Folder[]; dir: string | null; open: (p: string) => void; onDropTracks: (ids: number[], folder: string) => void; total: number }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const kids = (p: string) => folders.filter((x) => parent(x.path) === p);
  const Node = ({ path, depth }: { path: string; depth: number }) => {
    const f = folders.find((x) => x.path === path);
    const children = kids(path);
    const isOpen = !collapsed.has(path);
    const drop = useTrackDrop((ids) => onDropTracks(ids, path));
    return (
      <div>
        <div {...drop.props} className={`flex items-center gap-1.5 pr-2 py-1.5 rounded-md text-sm cursor-pointer transition ${dir === path ? 'bg-gray-700 text-white' : 'text-gray-300 hover:bg-gray-700/60'} ${drop.over ? 'ring-1 ring-red-500 bg-red-500/10' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }} onClick={() => open(path)}>
          <button className="w-3 text-[9px] text-gray-500 flex-shrink-0" onClick={(e) => { e.stopPropagation(); const n = new Set(collapsed); n.has(path) ? n.delete(path) : n.add(path); setCollapsed(n); }}>
            {children.length > 0 && <FontAwesomeIcon icon={isOpen ? faChevronDown : faChevronRight} />}
          </button>
          <FontAwesomeIcon icon={dir === path ? faFolderOpen : faFolder} className={`text-xs ${path ? 'text-yellow-500/80' : 'text-red-400'}`} />
          <span className="truncate flex-1">{path ? base(path) : 'Knižnica'}</span>
          <span className="text-[10px] text-gray-500">{path ? f?.tracks : total}</span>
        </div>
        {isOpen && children.map((c) => <Node key={c.path} path={c.path} depth={depth + 1} />)}
      </div>
    );
  };
  return <Node path="" depth={0} />;
}

function FolderTile({ folder, canEdit, onOpen, onRename, onDelete, onDropTracks }: {
  folder: Folder; canEdit: boolean; onOpen: () => void; onRename: () => void; onDelete: () => void; onDropTracks: (ids: number[]) => void;
}) {
  const drop = useTrackDrop(onDropTracks);
  return (
    <div {...drop.props} onClick={onOpen}
      className={`group flex items-center gap-3 p-3 bg-gray-800 rounded-lg cursor-pointer hover:bg-gray-700 transition ${drop.over ? 'ring-1 ring-red-500 bg-red-500/10' : ''}`}>
      <FontAwesomeIcon icon={faFolder} className="text-xl text-yellow-500/80" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-white truncate">{base(folder.path)}</div>
        <div className="text-[11px] text-gray-400"><FontAwesomeIcon icon={faMusic} className="mr-1" />{folder.tracks}</div>
      </div>
      {canEdit && (
        <div className="hidden group-hover:flex items-center">
          <button className="btn-ghost" title="Premenovať" onClick={(e) => { e.stopPropagation(); onRename(); }}><FontAwesomeIcon icon={faPen} /></button>
          {folder.tracks === 0 && <button className="btn-ghost hover:text-red-400" title="Zmazať" onClick={(e) => { e.stopPropagation(); onDelete(); }}><FontAwesomeIcon icon={faTrash} /></button>}
        </div>
      )}
    </div>
  );
}

function Tags({ tags, editable, onChange, onPick }: { tags: string[]; editable: boolean; onChange: (t: string[]) => void; onPick: (t: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [v, setV] = useState('');
  return (
    <div className="flex flex-wrap items-center gap-1">
      {tags.map((t) => (
        <span key={t} className="badge gap-1">
          <button className="hover:text-white" onClick={() => onPick(t)}>#{t}</button>
          {editable && <button className="text-gray-500 hover:text-red-400" onClick={() => onChange(tags.filter((x) => x !== t))}><FontAwesomeIcon icon={faXmark} className="text-[9px]" /></button>}
        </span>
      ))}
      {editable && (adding
        ? <input autoFocus className="bg-gray-900 border border-gray-600 rounded px-1.5 py-0.5 text-[11px] w-24 text-white focus:outline-none focus:border-red-500" value={v}
            onChange={(e) => setV(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && v.trim()) { onChange([...tags, ...v.split(',')]); setV(''); setAdding(false); } if (e.key === 'Escape') setAdding(false); }}
            onBlur={() => { if (v.trim()) onChange([...tags, ...v.split(',')]); setV(''); setAdding(false); }} />
        : <button className="text-[11px] text-gray-500 hover:text-white px-1" onClick={() => setAdding(true)}>+ tag</button>)}
    </div>
  );
}

function Inline({ value, onSave, placeholder, className = '', list }: { value: string; onSave: (v: string) => void; placeholder?: string; className?: string; list?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input list={list} placeholder={placeholder}
      className={`w-full bg-transparent border border-transparent rounded px-1 py-0.5 hover:border-gray-600 focus:border-red-500 focus:outline-none placeholder-gray-600 ${className}`}
      value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSave(v)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
  );
}
