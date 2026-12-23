'use client';
// Library as a file browser: folder tree, path breadcrumbs, subfolders + tracks of the current folder,
// drag rows onto a folder to move them, drop files to upload into the current folder.
// A track's details (name, kind, folder, genres, tags) are edited in a drawer; the same drawer sets genres/tags for a selection.
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faUpload, faTrash, faFolder, faFolderOpen, faFolderPlus, faPen, faXmark, faTags, faChevronRight, faChevronDown, faMusic, faBell, faGuitar, faHashtag, faLayerGroup, faUser, faFilter, faClock, faCalendarDay, faTowerBroadcast, faDownload,
} from '@fortawesome/free-solid-svg-icons';
import { api, dateSk, dur, type Folder, type Me, type Segment, type Track } from './api';
import { FilterBar, type Crumb } from './kit';
import { useLive } from './live';
import { DropTarget, DropZone, UploadProgress, usePreventWindowDrop, useUploader } from './upload';
import { PlayButton, PreviewBar } from './preview';
import { EXPLICIT_HOURS } from '@/lib/explicit';
import { Checkbox, ChipPicker, Drawer, ExplicitMark, Field, KindIcon, TrackTitle, SearchBox, LIBRARY_KINDS, Segmented, Select, TRACK_KINDS, isMedia, kindInfo, type ChipState } from './controls';
import { confirmDialog, promptDialog, toast } from './dialogs';

const DRAG = 'application/x-tlis-tracks';
const DRAG_FOLDER = 'application/x-tlis-folder';
let draggedFolder: string | null = null; // dataTransfer cannot be read during dragover
const canMoveTo = (from: string | null, to: string) => !!from && from !== to && parent(from) !== to && !to.startsWith(`${from}/`);
const parent = (p: string) => p.split('/').slice(0, -1).join('/');
const base = (p: string) => p.split('/').pop() ?? p;
const join = (a: string, b: string) => [a, b].filter(Boolean).join('/');
const cleanTag = (s: string) => s.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-');

export default function LibraryView({ me }: { me: Me }) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [dir, setDir] = useState('');
  const [kind, setKind] = useState<'all' | Track['kind']>('all');
  const [q, setQ] = useState('');
  const [genre, setGenre] = useState('');
  const [tag, setTag] = useState('');
  const [more, setMore] = useState<Filters>(NO_FILTERS);
  const [segs, setSegs] = useState<Segment[]>([]);
  const [moreOpen, setMoreOpen] = useState(false);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [edit, setEdit] = useState<number[] | null>(null); // track ids open in the drawer
  const up = useUploader();
  usePreventWindowDrop();

  const load = useCallback(async () => {
    try {
      const [t, f, s] = await Promise.all([api<Track[]>('/api/tracks?all=1'), api<Folder[]>('/api/folders'), api<Segment[]>('/api/segments')]);
      setTracks(t); setFolders(f); setSegs(s.filter((x) => x.kind === 'playlist' && x.orderMode === 'shuffle'));
    } catch (e) { toast((e as Error).message, 'err'); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useLive(['library', 'segments'], load);
  useEffect(() => setSel(new Set()), [dir]);

  const genres = useMemo(() => [...new Set(tracks.flatMap((t) => t.genres))].sort((a, b) => a.localeCompare(b)), [tracks]);
  const allTags = useMemo(() => [...new Set(tracks.flatMap((t) => t.tags))].sort(), [tracks]);
  const people = useMemo(() => [...new Map(tracks.filter((t) => t.uploadedBy).map((t) => [t.uploadedBy!, t.uploaderName ?? '?']))].sort((a, b) => a[1].localeCompare(b[1])), [tracks]);
  const inSegs = useMemo(() => new Map(segs.map((s) => [s.id, new Set([...s.songIds, ...s.jingleIds])])), [segs]);
  const filtersOn = Object.values(more).filter(Boolean).length;
  const searching = !!(q || genre || tag || filtersOn);
  const clear = () => { setQ(''); setGenre(''); setTag(''); setMore(NO_FILTERS); };
  const up1 = (p: Partial<Filters>) => setMore((m) => ({ ...m, ...p }));
  const f = q.toLowerCase();
  const shown = tracks.filter((t) => (kind === 'all' || t.kind === kind)
    && (searching ? true : t.folder === dir)
    && (!f || `${t.title} ${t.artist ?? ''} ${t.folder}`.toLowerCase().includes(f))
    && (!genre || t.genres.includes(genre)) && (!tag || t.tags.includes(tag)) && passes(t, more, inSegs));
  // songs first, then jingles, recordings, pictures, videos: kinds never mix in one run of rows
  const groups = LIBRARY_KINDS.map((k) => ({ kind: k.value, list: shown.filter((t) => t.kind === k.value) })).filter((g) => g.list.length);
  const subfolders = searching ? [] : folders.filter((x) => parent(x.path) === dir && x.path !== '');
  const mine = (t: Track) => me.manageAll || t.uploadedBy === me.id;

  const run = async (p: Promise<unknown>, ok?: string) => { try { await p; if (ok) toast(ok); } catch (e) { toast((e as Error).message, 'err'); } await load(); };
  const bulk = (body: Record<string, unknown>, ok?: string) => run(api('/api/tracks/bulk', { method: 'POST', json: { ids: [...sel], ...body } }).then(() => setSel(new Set())), ok);
  const move = (ids: number[], folder: string) => run(api('/api/tracks/bulk', { method: 'POST', json: { ids, folder } }), `Presunuté do „${folder || 'Knižnica'}“.`);
  const upload = async (files: File[]) => { if (files.length) { await up.upload(files, kind === 'all' ? 'song' : kind, dir); load(); } };
  const moveFolder = async (from: string, to: string) => {
    if (!canMoveTo(from, to)) return;
    const target = join(to, base(from));
    if (folders.some((x) => x.path === target) && !await confirmDialog({ title: `V „${to || 'Knižnica'}“ už je priečinok „${base(from)}“`, text: 'Obsah oboch sa spojí do jedného.', confirmLabel: 'Spojiť' })) return;
    await run(api('/api/folders', { method: 'PATCH', json: { from, to: target } }), `Priečinok je v „${to || 'Knižnica'}“.`);
    if (dir === from || dir.startsWith(`${from}/`)) setDir(target + dir.slice(from.length));
  };
  const canFolder = (x?: Folder) => !!x && (me.manageAll || x.createdBy === me.id);
  const newFolder = async () => {
    const n = await promptDialog({ title: 'Nový priečinok', text: `Vznikne v „${dir || 'Knižnica'}“.`, label: 'Názov', confirmLabel: 'Vytvoriť' });
    if (n?.trim()) run(api('/api/folders', { method: 'POST', json: { path: join(dir, n) } }));
  };
  const renameFolder = async (path: string) => {
    const n = await promptDialog({ title: 'Premenovať priečinok', text: 'Nový názov, alebo celá cesta na presun (napr. Kordo/Chill).', label: 'Názov', value: base(path), confirmLabel: 'Uložiť' });
    if (n?.trim() && n !== base(path) && n !== path) run(api('/api/folders', { method: 'PATCH', json: { from: path, to: n.includes('/') ? n : join(parent(path), n) } }));
  };
  const deleteFolder = async (path: string) => {
    if (await confirmDialog({ title: `Zmazať priečinok „${path}“?`, text: 'Priečinok je prázdny, nič iné sa nestratí.', danger: true })) run(api(`/api/folders?path=${encodeURIComponent(path)}`, { method: 'DELETE' }));
  };
  const deleteTrack = async (t: Track) => {
    if (await confirmDialog({ title: `Zmazať „${t.title}“?`, text: 'Zmizne aj zo všetkých blokov. Nedá sa to vrátiť.', danger: true })) run(api(`/api/tracks/${t.id}`, { method: 'DELETE' }), 'Zmazané.');
  };
  const deleteSel = async () => {
    if (await confirmDialog({ title: `Zmazať ${sel.size} vybraných?`, text: 'Zmiznú aj zo všetkých blokov. Nedá sa to vrátiť.', danger: true })) bulk({ delete: true }, 'Zmazané.');
  };

  const crumbs: Crumb[] = [{ label: 'Knižnica', go: () => setDir('') }, ...(dir ? dir.split('/').map((p, i, a) => ({ label: p, go: () => setDir(a.slice(0, i + 1).join('/')) })) : [])];
  const allSel = shown.length > 0 && shown.every((t) => sel.has(t.id));
  const toggle = (id: number) => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); setSel(n); };
  const cols = searching ? 9 : 8;

  return (
    <DropZone onFiles={upload} label={`Pusti sem súbory, nahrajú sa do „${dir || 'Knižnica'}“`} className="min-h-[calc(100vh-2rem)]">
      <FilterBar crumbs={searching ? [{ label: 'Knižnica', go: clear }, { label: 'Hľadanie' }] : crumbs}>
        <SearchBox value={q} onChange={setQ} placeholder="Hľadať všade…" className="py-1.5 px-2.5 text-xs w-52" />
        <button className="btn" onClick={newFolder}><FontAwesomeIcon icon={faFolderPlus} /> Priečinok</button>
        <label className="btn-primary py-1.5 text-xs">
          <FontAwesomeIcon icon={faUpload} /> Nahrať
          <input type="file" accept="audio/*,image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime" multiple hidden onChange={(e) => { upload([...(e.target.files ?? [])]); e.target.value = ''; }} />
        </label>
      </FilterBar>

      <div className="page-pad grid grid-cols-1 lg:grid-cols-[220px_minmax(0,1fr)] gap-3 items-start">
        <div className="card card-tile p-2 lg:sticky lg:top-[57px] lg:max-h-[calc(100vh-70px)] overflow-auto">
          <Tree folders={folders} dir={searching ? null : dir} open={(p) => { clear(); setDir(p); }} onDropTracks={move} onDropFolder={moveFolder} canFolder={canFolder} total={tracks.length} />
        </div>

        <div className="space-y-3 min-w-0 pb-16">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented value={kind} onChange={setKind} className="bg-gray-800"
              options={[{ value: 'all', label: 'Všetko', icon: faLayerGroup }, ...LIBRARY_KINDS.map((k) => ({ value: k.value, label: k.plural, icon: k.icon }))]} />
            <Select small icon={faGuitar} className="w-44 bg-gray-800 border-gray-800" value={genre} onChange={setGenre}
              options={[{ value: '', label: 'Všetky žánre' }, ...genres.map((g) => ({ value: g, label: g }))]} />
            <Select small icon={faHashtag} className="w-44 bg-gray-800 border-gray-800" value={tag} onChange={setTag}
              options={[{ value: '', label: 'Všetky tagy' }, ...allTags.map((g) => ({ value: g, label: `#${g}` }))]} />
            <Select small icon={faUser} className="w-44 bg-gray-800 border-gray-800" value={more.who} onChange={(v) => up1({ who: v })}
              options={[{ value: '', label: 'Pridal ktokoľvek' }, ...people.map(([id, name]) => ({ value: id, label: name }))]} />
            <button className={`btn ${moreOpen ? 'text-white' : ''}`} onClick={() => setMoreOpen(!moreOpen)}><FontAwesomeIcon icon={faFilter} /> Viac filtrov{filtersOn - (more.who ? 1 : 0) > 0 && ` · ${filtersOn - (more.who ? 1 : 0)}`}</button>
            {searching && <button className="btn-ghost" onClick={clear}><FontAwesomeIcon icon={faXmark} /> Zrušiť filter</button>}
            {up.busy && <span className="text-xs text-gray-400 ml-auto">Nahrávam…</span>}
          </div>
          {moreOpen && (
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2">
              <Select small icon={faLayerGroup} className="bg-gray-800 border-gray-800" value={more.seg} onChange={(v) => up1({ seg: v })}
                options={[{ value: '', label: 'V hocijakom bloku' }, { value: 'none', label: 'V žiadnom bloku' }, ...segs.map((s) => ({ value: String(s.id), label: s.name }))]} />
              <Select small className="bg-gray-800 border-gray-800" value={more.explicit} onChange={(v) => up1({ explicit: v })}
                options={[{ value: '', label: 'Explicit aj bez' }, { value: 'yes', label: 'Len explicit' }, { value: 'no', label: 'Bez explicit' }]} />
              <Select small icon={faClock} className="bg-gray-800 border-gray-800" value={more.length} onChange={(v) => up1({ length: v })}
                options={[{ value: '', label: 'Každá dĺžka' }, { value: '0-120', label: 'Do 2 min' }, { value: '120-300', label: '2 – 5 min' }, { value: '300-600', label: '5 – 10 min' }, { value: '600-', label: 'Nad 10 min' }]} />
              <Select small icon={faCalendarDay} className="bg-gray-800 border-gray-800" value={more.added} onChange={(v) => up1({ added: v })}
                options={[{ value: '', label: 'Pridané kedykoľvek' }, { value: '7', label: 'Pridané za 7 dní' }, { value: '30', label: 'Pridané za 30 dní' }, { value: '90', label: 'Pridané za 90 dní' }]} />
              <Select small icon={faTowerBroadcast} className="bg-gray-800 border-gray-800" value={more.played} onChange={(v) => up1({ played: v })}
                options={[{ value: '', label: 'Hralo aj nehralo' }, { value: 'never', label: 'Ešte nehralo' }, { value: '7', label: 'Hralo za 7 dní' }, { value: 'not30', label: 'Nehralo 30 dní' }]} />
            </div>
          )}
          <UploadProgress items={up.items} />

          {subfolders.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2">
              {subfolders.map((x) => (
                <FolderTile key={x.path} folder={x} canEdit={canFolder(x)} onDropFolder={(from) => moveFolder(from, x.path)}
                  onOpen={() => setDir(x.path)} onRename={() => renameFolder(x.path)} onDelete={() => deleteFolder(x.path)} onDropTracks={(ids) => move(ids, x.path)} />
              ))}
            </div>
          )}

          <div className="card card-tile card-flush !overflow-x-auto">
            {shown.length ? (
              <table className="table">
                <thead>
                  <tr>
                    <th className="w-7"><Checkbox checked={allSel} partial={sel.size > 0} onChange={() => setSel(allSel ? new Set() : new Set(shown.map((t) => t.id)))} /></th>
                    <th className="w-9" /><th className="col-main">Názov / interpret</th><th className="w-48">Žánre</th><th className="w-48">Tagy</th>
                    {searching && <th>Priečinok</th>}<th className="w-32">Pridal</th><th className="w-14">Dĺžka</th><th className="w-24" />
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g) => (
                    <Fragment key={g.kind}>
                      {kind === 'all' && (
                        <tr className="!bg-transparent">
                          <td colSpan={cols} className="!py-1.5 !bg-gray-900/40 text-[11px] font-semibold uppercase tracking-wide !text-gray-400">
                            <FontAwesomeIcon icon={kindInfo(g.kind).icon} className={`mr-2 ${{ song: '', jingle: 'text-orange-400', recording: 'text-sky-400', image: 'text-emerald-400', video: 'text-violet-400' }[g.kind]}`} />
                            {kindInfo(g.kind).plural} · {g.list.length}
                          </td>
                        </tr>
                      )}
                      {g.list.map((t) => (
                        <tr key={t.id} draggable={mine(t)} className={sel.has(t.id) ? 'bg-red-500/5' : ''}
                          onDragStart={(e) => { const ids = sel.has(t.id) ? [...sel] : [t.id]; e.dataTransfer.setData(DRAG, JSON.stringify(ids)); e.dataTransfer.effectAllowed = 'move'; }}>
                          <td><Checkbox checked={sel.has(t.id)} onChange={() => toggle(t.id)} /></td>
                          <td>{t.kind === 'image' ? null : <PlayButton track={t} />}</td>
                          <td className="min-w-[200px]">
                            <div className="flex items-center gap-2.5">
                              <KindIcon kind={t.kind} />
                              <div className="min-w-0 flex-1">
                                <TrackTitle track={t} className="font-medium text-white" />
                                {t.artist && <div className="text-xs text-gray-400 truncate">{t.artist}</div>}
                              </div>
                            </div>
                            <PreviewBar track={t} />
                          </td>
                          <td className="max-w-[12rem]"><Chips list={t.genres} empty="žáner" editable={mine(t)} onEdit={() => setEdit([t.id])} onPick={setGenre} /></td>
                          <td className="max-w-[12rem]"><Chips list={t.tags} prefix="#" empty="tag" editable={mine(t)} onEdit={() => setEdit([t.id])} onPick={setTag} /></td>
                          {searching && <td><button className="text-xs text-gray-400 hover:text-white whitespace-nowrap" onClick={() => { clear(); setDir(t.folder); }}><FontAwesomeIcon icon={faFolder} className="mr-1.5 text-yellow-500/80" />{t.folder || 'Knižnica'}</button></td>}
                          <td className="text-gray-400 text-xs max-w-[8rem]">
                            <div className="truncate">{t.uploaderName ?? '—'}</div>
                            <div className="text-[11px] text-gray-500 tabular-nums whitespace-nowrap" title="Pridané do knižnice">{dateSk(t.createdAt)}</div>
                          </td>
                          <td className="text-gray-400 text-xs tabular-nums">{dur(t.durationSec)}</td>
                          <td className="text-right whitespace-nowrap">
                            {t.previewUrl && <a className="btn-ghost" title="Stiahnuť" href={`${t.previewUrl}&download=1`} download><FontAwesomeIcon icon={faDownload} /></a>}
                            {mine(t) && <>
                              <button className="btn-ghost" title="Upraviť" onClick={() => setEdit([t.id])}><FontAwesomeIcon icon={faPen} /></button>
                              <button className="btn-ghost hover:text-red-400" title="Zmazať" onClick={() => deleteTrack(t)}><FontAwesomeIcon icon={faTrash} /></button>
                            </>}
                          </td>
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            ) : searching ? <div className="empty">Nič sa nenašlo.</div>
              : <DropTarget label="Pusti sem súbory alebo klikni" hint={`nahrajú sa do „${dir || 'Knižnica'}“ · mp3, flac, ogg, opus, wav, m4a, aac`} onFiles={upload} />}
          </div>
          <p className="text-[11px] text-gray-500">Skladby aj priečinky presunieš potiahnutím na priečinok vľavo alebo na dlaždicu priečinka. Súbory pustené na stránku sa nahrajú do aktuálneho priečinka.</p>
        </div>
      </div>

      {/* selection actions float over the page, so selecting a row never moves the table */}
      {sel.size > 0 && (
        <div className="fixed bottom-5 left-1/2 md:left-[calc(50%+6.5rem)] lg:left-[calc(50%+7rem)] -translate-x-1/2 z-30 pop-in max-w-[calc(100vw-1.5rem)]">
          <div className="flex items-center gap-1.5 pl-4 pr-2 py-2 bg-gray-700 border border-gray-600 rounded-xl shadow-2xl whitespace-nowrap overflow-x-auto">
            <span className="text-xs text-white font-semibold mr-2">{sel.size} vybraných</span>
            <Select small label="Presunúť do…" icon={faFolder} className="bg-gray-600 border-gray-600" onChange={(v: string) => bulk({ folder: v === '/' ? '' : v }, 'Presunuté.')}
              options={[{ value: '/', label: 'Knižnica (koreň)', icon: faFolderOpen }, ...folders.map((x) => ({ value: x.path, label: x.path, icon: faFolder }))]} />
            <button className="btn bg-gray-600 hover:bg-gray-500" onClick={() => setEdit([...sel])}><FontAwesomeIcon icon={faTags} /> Žánre, tagy, E</button>
            <Select small label="Zmeniť druh…" icon={faMusic} className="bg-gray-600 border-gray-600" onChange={(v: Track['kind']) => bulk({ kind: v }, `Zmenené na: ${kindInfo(v).plural.toLowerCase()}.`)}
              options={TRACK_KINDS.map((k) => ({ value: k.value, label: k.plural, icon: k.icon }))} />
            <span className="w-px h-5 bg-gray-500 mx-1" />
            <button className="btn-ghost hover:text-red-400 hover:bg-gray-600" onClick={deleteSel}><FontAwesomeIcon icon={faTrash} /> Zmazať</button>
            <button className="btn-ghost hover:bg-gray-600" title="Zrušiť výber" onClick={() => setSel(new Set())}><FontAwesomeIcon icon={faXmark} /></button>
          </div>
        </div>
      )}

      {edit && (
        <TrackDrawer tracks={tracks.filter((t) => edit.includes(t.id))} genres={genres} tags={allTags} folders={folders}
          onClose={() => setEdit(null)} onSaved={() => { setSel(new Set()); load(); }} />
      )}
    </DropZone>
  );
}

/**
 * Genres or tags of a row, always one line: as many chips as fit, then "+N" (hover lists the rest, click edits).
 * A chip filters the list by it; the pen (or the empty placeholder) opens the drawer.
 */
function Chips({ list, prefix = '', empty, editable, onEdit, onPick }: { list: string[]; prefix?: string; empty: string; editable: boolean; onEdit: () => void; onPick: (v: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(list.length);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const widths = [...(probe.current?.children ?? [])].map((c) => (c as HTMLElement).offsetWidth);
      const GAP = 4, MORE = 30, PEN = editable ? 18 : 0;
      let used = PEN, n = 0;
      for (let i = 0; i < widths.length; i++) {
        const rest = i < widths.length - 1 ? MORE + GAP : 0; // room for "+N" unless this is the last chip
        if (used + widths[i] + rest > el.clientWidth) break;
        used += widths[i] + GAP; n++;
      }
      setFit(n);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [list, prefix, editable]);

  const hidden = list.slice(fit);
  return (
    <div ref={box} className="group/c relative flex flex-nowrap items-center gap-1 min-h-[24px] min-w-0 overflow-hidden">
      {/* invisible copy of every chip, only to measure widths */}
      <div ref={probe} aria-hidden className="absolute invisible flex gap-1 whitespace-nowrap pointer-events-none">
        {list.map((x) => <span key={x} className="badge whitespace-nowrap">{prefix}{x}</span>)}
      </div>
      {list.slice(0, fit).map((x) => (
        <button key={x} className="badge whitespace-nowrap flex-shrink-0 hover:bg-gray-600 hover:text-white" title="Filtrovať" onClick={() => onPick(x)}>{prefix}{x}</button>
      ))}
      {hidden.length > 0 && (
        <button className="badge whitespace-nowrap flex-shrink-0 hover:bg-gray-600 hover:text-white" title={hidden.map((x) => prefix + x).join(', ')} onClick={editable ? onEdit : undefined}>
          +{hidden.length}
        </button>
      )}
      {editable && (list.length
        ? <button className="text-[10px] text-gray-500 hover:text-white px-1 flex-shrink-0 opacity-0 group-hover/c:opacity-100 focus:opacity-100" title="Upraviť" onClick={onEdit}><FontAwesomeIcon icon={faPen} /></button>
        : <button className="text-[11px] text-gray-500 hover:text-white whitespace-nowrap" onClick={onEdit}>+ {empty}</button>)}
    </div>
  );
}

/**
 * One track: name, artist, kind, folder, genres, tags. Several tracks: only genres and tags, where a chip is
 * full (all have it), outlined (some have it) or empty; clicking sets it for all or removes it from all.
 */
function TrackDrawer({ tracks, genres, tags, folders, onClose, onSaved }: {
  tracks: Track[]; genres: string[]; tags: string[]; folders: Folder[]; onClose: () => void; onSaved: () => void;
}) {
  const one = tracks.length === 1 ? tracks[0] : null;
  const initial = (key: 'genres' | 'tags') => {
    const m = new Map<string, ChipState>();
    for (const name of new Set(tracks.flatMap((t) => t[key]))) m.set(name, tracks.every((t) => t[key].includes(name)) ? 'on' : 'some');
    return m;
  };
  const [g0] = useState(() => initial('genres'));
  const [t0] = useState(() => initial('tags'));
  const [g, setG] = useState(g0);
  const [tg, setTg] = useState(t0);
  const [d, setD] = useState({ title: one?.title ?? '', artist: one?.artist ?? '', kind: one?.kind ?? 'song', folder: one?.folder ?? '' });
  const [busy, setBusy] = useState(false);
  const audio = tracks.filter((t) => !isMedia(t.kind));
  const [explicit, setExplicit] = useState<boolean | null>(() => (audio.every((t) => t.explicit) ? true : audio.some((t) => t.explicit) ? null : false)); // null = some of them
  const flip = (m: Map<string, ChipState>, set: (m: Map<string, ChipState>) => void) => (name: string) => { const n = new Map(m); n.set(name, m.get(name) === 'on' ? 'off' : 'on'); set(n); };
  const diff = (now: Map<string, ChipState>, was: Map<string, ChipState>) => ({
    add: [...now].filter(([k, v]) => v === 'on' && was.get(k) !== 'on').map(([k]) => k),
    remove: [...now].filter(([k, v]) => v === 'off' && was.has(k)).map(([k]) => k),
  });
  const on = (m: Map<string, ChipState>) => [...m].filter(([, v]) => v === 'on').map(([k]) => k);

  const save = async () => {
    setBusy(true);
    try {
      if (one) {
        await api(`/api/tracks/${one.id}`, { method: 'PATCH', json: { title: d.title, artist: d.artist || null, kind: d.kind, folder: d.folder, genres: on(g), tags: on(tg), explicit: !!explicit } });
      } else {
        const dg = diff(g, g0), dt = diff(tg, t0);
        await api('/api/tracks/bulk', { method: 'POST', json: { ids: tracks.map((t) => t.id), addGenres: dg.add, removeGenres: dg.remove, addTags: dt.add, removeTags: dt.remove, ...(explicit !== null && { explicit }) } });
      }
      toast('Uložené.'); onSaved(); onClose();
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  if (!tracks.length) return null;

  return (
    <Drawer onClose={onClose} width={480} title={one ? one.title : `${tracks.length} vybraných`} subtitle={one ? `${dur(one.durationSec)} · ${one.folder || 'Knižnica'}` : 'žánre, tagy a explicit pre celý výber'}
      icon={one ? <PlayButton track={one} /> : undefined}
      footer={<>
        <button className="btn-primary py-1.5 text-xs" disabled={busy} onClick={save}>Uložiť</button>
        <button className="btn-ghost" onClick={onClose}>Zrušiť</button>
      </>}>
      <div className="space-y-5">
        {one && <>
          <PreviewBar track={one} />
          <Field label="Názov"><input className="field" value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} /></Field>
          <Field label="Interpret"><input className="field" value={d.artist} placeholder="neuvedený" onChange={(e) => setD({ ...d, artist: e.target.value })} /></Field>
          {!isMedia(one.kind) && <Field label="Druh"><Segmented value={d.kind} onChange={(v) => setD({ ...d, kind: v })} options={TRACK_KINDS.map((k) => ({ value: k.value, label: k.label, icon: k.icon }))} /></Field>}
          <div className="grid grid-cols-1 gap-3">
            <Field label="Priečinok">
              <Select value={d.folder} icon={faFolder} onChange={(v) => setD({ ...d, folder: v })}
                options={[{ value: '', label: 'Knižnica (koreň)' }, ...folders.map((x) => ({ value: x.path, label: x.path }))]} />
            </Field>
          </div>
        </>}
        {audio.length > 0 && (
          <Checkbox checked={!!explicit} partial={explicit === null} onChange={setExplicit}
            label={<span className="flex items-center gap-1.5 text-sm">Explicitná <ExplicitMark on /> <span className="text-xs text-gray-500">hrá len {EXPLICIT_HOURS}</span></span>} />
        )}
        <Field label="Žánre">
          <ChipPicker options={[...new Set([...genres, ...g.keys()])]} stateOf={(n) => g.get(n) ?? 'off'} onToggle={flip(g, setG)} placeholder="Hľadať alebo vytvoriť žáner…" />
        </Field>
        <Field label="Tagy">
          <ChipPicker options={[...new Set([...tags, ...tg.keys()])]} stateOf={(n) => tg.get(n) ?? 'off'} onToggle={flip(tg, setTg)} prefix="#" clean={cleanTag} placeholder="Hľadať alebo vytvoriť tag…" />
        </Field>
      </div>
    </Drawer>
  );
}

interface Filters { who: string; seg: string; explicit: string; length: string; added: string; played: string }
const NO_FILTERS: Filters = { who: '', seg: '', explicit: '', length: '', added: '', played: '' };
function passes(t: Track, f: Filters, inSegs: Map<number, Set<number>>) {
  const ago = (ms: number | null, days: string) => ms != null && Date.now() - ms <= Number(days) * 86_400_000;
  if (f.who && t.uploadedBy !== f.who) return false;
  if (f.seg === 'none' ? [...inSegs.values()].some((s) => s.has(t.id)) : f.seg && !inSegs.get(Number(f.seg))?.has(t.id)) return false;
  if (f.explicit && t.explicit !== (f.explicit === 'yes')) return false;
  if (f.length) { const [a, b] = f.length.split('-').map(Number); if (t.durationSec < a || (b && t.durationSec >= b)) return false; }
  if (f.added && !ago(t.createdAt, f.added)) return false;
  if (f.played === 'never' ? t.lastPlayedAt != null : f.played === 'not30' ? ago(t.lastPlayedAt, '30') : f.played && !ago(t.lastPlayedAt, f.played)) return false;
  return true;
}

/** Accepts dragged track rows, and a folder dragged from the tree or a tile when it may go here (`path`). */
function useTrackDrop(path: string, onDropTracks: (ids: number[]) => void, onDropFolder: (from: string) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e: React.DragEvent) => {
        const types = [...e.dataTransfer.types];
        if (types.includes(DRAG) || (types.includes(DRAG_FOLDER) && canMoveTo(draggedFolder, path))) { e.preventDefault(); setOver(true); }
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: React.DragEvent) => {
        const d = e.dataTransfer.getData(DRAG), from = e.dataTransfer.getData(DRAG_FOLDER);
        setOver(false);
        if (d) { e.preventDefault(); onDropTracks(JSON.parse(d)); } else if (from) { e.preventDefault(); onDropFolder(from); }
      },
    },
  };
}

/** Makes a folder draggable. */
const folderDrag = (path: string, can: boolean) => (can ? {
  draggable: true,
  onDragStart: (e: React.DragEvent) => { e.stopPropagation(); draggedFolder = path; e.dataTransfer.setData(DRAG_FOLDER, path); e.dataTransfer.effectAllowed = 'move'; },
  onDragEnd: () => { draggedFolder = null; },
} : {});

interface FolderDrop { onDropFolder: (from: string, to: string) => void; canFolder: (x?: Folder) => boolean }

function TreeNode({ path, depth, folders, dir, open, onDropTracks, onDropFolder, canFolder, total, collapsed, setCollapsed }: FolderDrop & {
  path: string; depth: number; folders: Folder[]; dir: string | null; open: (p: string) => void; onDropTracks: (ids: number[], folder: string) => void; total: number;
  collapsed: Set<string>; setCollapsed: (s: Set<string>) => void;
}) {
  const f = folders.find((x) => x.path === path);
  const children = folders.filter((x) => parent(x.path) === path && x.path !== '');
  const isOpen = !collapsed.has(path);
  const drop = useTrackDrop(path, (ids) => onDropTracks(ids, path), (from) => onDropFolder(from, path));
  return (
    <div>
      <div {...drop.props} {...folderDrag(path, !!path && canFolder(f))} className={`flex items-center gap-1.5 pr-2 py-1.5 rounded-md text-sm cursor-pointer transition ${dir === path ? 'bg-gray-700 text-white' : 'text-gray-300 hover:bg-gray-700/60'} ${drop.over ? 'ring-1 ring-red-500 bg-red-500/10' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }} onClick={() => open(path)}>
        <button className="w-3 text-[9px] text-gray-500 flex-shrink-0" onClick={(e) => { e.stopPropagation(); const n = new Set(collapsed); if (n.has(path)) n.delete(path); else n.add(path); setCollapsed(n); }}>
          {children.length > 0 && <FontAwesomeIcon icon={isOpen ? faChevronDown : faChevronRight} />}
        </button>
        <FontAwesomeIcon icon={dir === path ? faFolderOpen : faFolder} className={`text-xs ${path ? 'text-yellow-500/80' : 'text-red-400'}`} />
        <span className="truncate flex-1">{path ? base(path) : 'Knižnica'}</span>
        <span className="text-[10px] text-gray-500">{path ? f?.tracks : total}</span>
      </div>
      {isOpen && children.map((c) => (
        <TreeNode key={c.path} path={c.path} depth={depth + 1} folders={folders} dir={dir} open={open} onDropTracks={onDropTracks} onDropFolder={onDropFolder} canFolder={canFolder} total={total} collapsed={collapsed} setCollapsed={setCollapsed} />
      ))}
    </div>
  );
}

function Tree(p: FolderDrop & { folders: Folder[]; dir: string | null; open: (p: string) => void; onDropTracks: (ids: number[], folder: string) => void; total: number }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  return <TreeNode path="" depth={0} {...p} collapsed={collapsed} setCollapsed={setCollapsed} />;
}

function FolderTile({ folder, canEdit, onOpen, onRename, onDelete, onDropTracks, onDropFolder }: {
  onDropFolder: (from: string) => void;
  folder: Folder; canEdit: boolean; onOpen: () => void; onRename: () => void; onDelete: () => void; onDropTracks: (ids: number[]) => void;
}) {
  const drop = useTrackDrop(folder.path, onDropTracks, onDropFolder);
  return (
    <div {...drop.props} {...folderDrag(folder.path, canEdit)} onClick={onOpen}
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
