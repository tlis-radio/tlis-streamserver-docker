'use client';
// One mountpoint's segments as cards: its Default, the ones scheduled on it, and the rest.
// A card opens the segment in a drawer: its tracks (picked from a library browser right there), jingles and rules.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faPlus, faTrash, faPen, faXmark, faCalendarDays, faMusic, faBell, faTowerBroadcast, faFolder, faChevronRight, faCheck, faUpload, faGuitar, faHashtag, faLock,
} from '@fortawesome/free-solid-svg-icons';
import { api, dur, ruleText, type Rule, type Segment, type Track } from './api';
import { FilterBar } from './kit';
import { streamCrumbs, useNav } from './nav';
import { DropZone, UploadProgress, usePreventWindowDrop, useUploader } from './upload';
import { PlayButton, PreviewBar } from './preview';
import { COLORS, ColorField, Drawer, Field, KindIcon, NumberField, SearchBox, Segmented, Select } from './controls';
import { confirmDialog, toast } from './dialogs';
import RuleDrawer from './RuleDrawer';

type Draft = Pick<Segment, 'name' | 'color' | 'jingleEvery' | 'startJingleId' | 'endJingleId' | 'songIds' | 'jingleIds'>;
const draftOf = (s: Segment | null): Draft => s
  ? { name: s.name, color: s.color, jingleEvery: s.jingleEvery, startJingleId: s.startJingleId, endJingleId: s.endJingleId, songIds: s.songIds, jingleIds: s.jingleIds }
  : { name: '', color: COLORS[Math.floor(Math.random() * (COLORS.length - 2))], jingleEvery: 3, startJingleId: null, endJingleId: null, songIds: [], jingleIds: [] };

export default function SegmentsView() {
  const nav = useNav();
  const stream = nav.route.stream!;
  const cur = nav.streams.find((x) => x.name === stream);
  const [segs, setSegs] = useState<Segment[]>([]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [open, setOpen] = useState<number | 'new' | null>(null);
  const [q, setQ] = useState('');
  usePreventWindowDrop();

  const load = useCallback(async () => {
    try {
      const [s, t, r] = await Promise.all([api<Segment[]>('/api/segments'), api<Track[]>('/api/tracks'), api<Rule[]>('/api/rules')]);
      setSegs(s.filter((x) => x.kind === 'playlist')); setTracks(t); setRules(r); // singles and Live markers live only in the calendar
    } catch (e) { toast((e as Error).message, 'err'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const durOf = useMemo(() => new Map(tracks.map((t) => [t.id, t.durationSec])), [tracks]);
  const groups = useMemo(() => {
    const here = new Set(rules.filter((r) => r.stream === stream).map((r) => r.segmentId));
    const byName = (a: Segment, b: Segment) => a.name.localeCompare(b.name);
    const f = q.trim().toLowerCase();
    const ok = (s: Segment) => !f || s.name.toLowerCase().includes(f);
    return [
      { title: 'Default', hint: 'hrá vždy, keď nehrá nič iné', list: segs.filter((s) => s.id === cur?.defaultSegmentId) },
      { title: 'Naplánované tu', hint: `majú pravidlo na /${stream}.mp3`, list: segs.filter((s) => !s.isDefault && here.has(s.id) && ok(s)).sort(byName) },
      { title: 'Ostatné', hint: 'zatiaľ tu nehrajú', list: segs.filter((s) => !s.isDefault && !here.has(s.id) && ok(s)).sort(byName) },
    ];
  }, [segs, cur?.defaultSegmentId, rules, stream, q]);
  const seg = typeof open === 'number' ? segs.find((s) => s.id === open) ?? null : null;

  return (
    <>
      <FilterBar crumbs={streamCrumbs(nav, 'segments')}>
        <SearchBox value={q} onChange={setQ} placeholder="Hľadať segment…" className="py-1.5 px-2.5 text-xs w-48" />
        <button className="btn" onClick={() => nav.go({ view: 'calendar', stream })}><FontAwesomeIcon icon={faCalendarDays} /> Kalendár</button>
        <button className="btn-primary py-1.5 text-xs" onClick={() => setOpen('new')}><FontAwesomeIcon icon={faPlus} /> Nový segment</button>
      </FilterBar>

      <div className="page-pad space-y-4">
        {groups.map((g) => (
          <section key={g.title}>
            <div className="flex items-baseline gap-3 mb-2 whitespace-nowrap">
              <h2 className="text-xs font-semibold text-white uppercase tracking-wide">{g.title}</h2>
              <span className="text-xs text-gray-500 truncate">{g.hint}</span>
            </div>
            {g.list.length ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {g.list.map((s) => {
                  const mine = rules.filter((r) => r.segmentId === s.id && r.stream === stream);
                  const total = s.songIds.reduce((a, id) => a + (durOf.get(id) ?? 0), 0);
                  return (
                    <button key={s.id} onClick={() => setOpen(s.id)}
                      className="group text-left bg-gray-800 hover:bg-gray-700/70 rounded-lg p-4 pl-5 relative overflow-hidden transition">
                      <span className="absolute inset-y-0 left-0 w-1.5" style={{ background: s.color }} />
                      <div className="flex items-center gap-2">
                        <span className="flex-1 min-w-0 text-sm font-semibold text-white truncate">{s.name}</span>
                        <FontAwesomeIcon icon={faPen} className="text-[11px] text-gray-500 opacity-0 group-hover:opacity-100 transition" />
                      </div>
                      <div className="flex items-center gap-3 mt-1.5 text-xs text-gray-400 whitespace-nowrap">
                        <span><FontAwesomeIcon icon={faMusic} className="mr-1.5 text-[10px]" />{s.songIds.length} · {dur(total)}</span>
                        <span><FontAwesomeIcon icon={faBell} className="mr-1.5 text-[10px] text-orange-400/80" />{s.jingleIds.length}</span>
                        {!s.isDefault && s.ownerName && <span className="truncate ml-auto text-gray-500">{s.ownerName}</span>}
                      </div>
                      {!s.isDefault && (
                        <div className="mt-3 pt-3 border-t border-gray-700/70 space-y-1">
                          {mine.slice(0, 3).map((r) => (
                            <div key={r.id} className="flex items-center gap-2 text-xs text-gray-300 whitespace-nowrap">
                              <FontAwesomeIcon icon={faTowerBroadcast} className="text-[10px] text-gray-500" />
                              <span className="truncate flex-1">{ruleText(r)}</span>
                              <span className="font-bold text-orange-400">P{r.priority}</span>
                            </div>
                          ))}
                          {mine.length > 3 && <div className="text-[11px] text-gray-500">+ {mine.length - 3} ďalšie</div>}
                          {!mine.length && <div className="text-xs text-gray-500">Bez pravidla, tu nehrá.</div>}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : <div className="text-xs text-gray-500 bg-gray-800/50 rounded-lg px-4 py-3">{q ? 'Nič sa nenašlo.' : 'Zatiaľ nič.'}</div>}
          </section>
        ))}
      </div>

      {open !== null && (open === 'new' || seg) && (
        <SegmentDrawer seg={seg} segs={segs} tracks={tracks} rules={seg ? rules.filter((r) => r.segmentId === seg.id) : []} stream={stream}
          reload={load} onCreated={(id) => setOpen(id)} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

function SegmentDrawer({ seg, segs, tracks, rules, stream, reload, onCreated, onClose }: {
  seg: Segment | null; segs: Segment[]; tracks: Track[]; rules: Rule[]; stream: string; reload: () => Promise<void>; onCreated: (id: number) => void; onClose: () => void;
}) {
  const nav = useNav();
  const me = nav.me;
  const editable = !seg || me.manageAll || seg.ownerId === me.id || (seg.isDefault && !!nav.streams.find((s) => s.defaultSegmentId === seg.id)?.canEditDefault);
  const canProgram = (name: string) => !!nav.streams.find((s) => s.name === name)?.canProgram;
  const [draft, setDraft] = useState<Draft>(() => draftOf(seg));
  const [saved, setSaved] = useState<Draft>(draft);
  const [tab, setTab] = useState<'song' | 'jingle' | 'rules'>('song');
  const [busy, setBusy] = useState(false);
  const [rule, setRule] = useState<Rule | 'new' | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const songs = useMemo(() => tracks.filter((t) => t.kind === 'song'), [tracks]);
  const jingles = useMemo(() => tracks.filter((t) => t.kind === 'jingle'), [tracks]);
  const isDefault = !!seg?.isDefault;

  const save = async () => {
    setBusy(true);
    try {
      const s = await api<Segment>(seg ? `/api/segments/${seg.id}` : '/api/segments', { method: seg ? 'PUT' : 'POST', json: { ...draft, name: draft.name.trim() || 'Nový segment' } });
      const d = draftOf(s);
      setDraft(d); setSaved(d);
      await reload();
      toast(seg ? 'Segment uložený.' : 'Segment vytvorený.');
      if (!seg) onCreated(s.id);
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  const close = async () => {
    if (!dirty || await confirmDialog({ title: 'Zahodiť neuložené zmeny?', text: 'Zmeny v tomto segmente sa neuložia.', confirmLabel: 'Zahodiť', danger: true })) onClose();
  };
  const remove = async () => {
    if (!seg || !await confirmDialog({ title: `Zmazať segment „${seg.name}“?`, text: 'Zmažú sa aj jeho pravidlá. Skladby v knižnici ostanú.', danger: true })) return;
    try { await api(`/api/segments/${seg.id}`, { method: 'DELETE' }); await reload(); toast('Segment zmazaný.'); onClose(); } catch (e) { toast((e as Error).message, 'err'); }
  };
  const jingleOptions = [{ value: 0, label: '— žiadny —' }, ...jingles.map((j) => ({ value: j.id, label: j.title, hint: dur(j.durationSec) }))];
  const sorted = [...rules].sort((a, b) => Number(b.stream === stream) - Number(a.stream === stream));
  const now = Date.now();

  return (
    <Drawer width={1040} onClose={close}
      title={seg ? (isDefault ? `Default · /${seg.defaultOf ?? '?'}.mp3` : 'Segment') : 'Nový segment'}
      subtitle={isDefault ? 'hrá 24/7 pod všetkými pravidlami' : seg ? `vlastník: ${seg.ownerName ?? '—'}` : 'pomenuj ho, vyber skladby a ulož'}
      footer={editable ? <>
        <button className="btn-primary py-1.5 text-xs" disabled={busy || (!!seg && !dirty)} onClick={save}>{seg ? 'Uložiť' : 'Vytvoriť segment'}</button>
        {dirty && seg && <button className="btn-ghost" onClick={() => setDraft(saved)}>Zrušiť zmeny</button>}
        {dirty && <span className="text-xs text-orange-400">neuložené zmeny</span>}
        <span className="flex-1" />
        {seg && !isDefault && <button className="btn-ghost hover:text-red-400" onClick={remove}><FontAwesomeIcon icon={faTrash} /> Zmazať segment</button>}
      </> : <span className="text-xs text-gray-400"><FontAwesomeIcon icon={faLock} className="mr-2" />Tento segment môže meniť len jeho vlastník alebo správca.</span>}>

      <div className="flex items-center gap-3 flex-wrap mb-3">
        <ColorField value={draft.color} disabled={!editable} onChange={(v) => set('color', v)} />
        <input className="field text-base font-semibold flex-1 min-w-[200px]" placeholder="Názov segmentu" autoFocus={!seg} maxLength={60}
          value={draft.name} disabled={!editable || isDefault} onChange={(e) => set('name', e.target.value)} />
        <Segmented value={tab} onChange={setTab} options={[
          { value: 'song', label: `Skladby · ${draft.songIds.length}`, icon: faMusic },
          { value: 'jingle', label: `Jingle · ${draft.jingleIds.length}`, icon: faBell },
          ...(isDefault ? [] : [{ value: 'rules' as const, label: `Vysielanie · ${rules.length}`, icon: faTowerBroadcast }]),
        ]} />
      </div>

      {tab === 'song' && (
        <TrackPicker key="song" kind="song" all={songs} chosen={draft.songIds} editable={editable} onChange={(ids) => set('songIds', ids)}
          hint="Hrajú náhodne: najprv nehrané, potom tie, čo hrali najdávnejšie." />
      )}

      {tab === 'jingle' && <>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3 p-3 bg-gray-900/40 rounded-lg">
          <Field label="Jingle po každých … skladbách (0 = nikdy)"><NumberField value={draft.jingleEvery} min={0} max={50} disabled={!editable} onChange={(v) => set('jingleEvery', v)} /></Field>
          <Field label="Úvodný jingle"><Select value={draft.startJingleId ?? 0} options={jingleOptions} disabled={!editable} onChange={(v) => set('startJingleId', v || null)} /></Field>
          <Field label="Záverečný jingle"><Select value={draft.endJingleId ?? 0} options={jingleOptions} disabled={!editable} onChange={(v) => set('endJingleId', v || null)} /></Field>
        </div>
        <TrackPicker key="jingle" kind="jingle" all={jingles} chosen={draft.jingleIds} editable={editable} onChange={(ids) => set('jingleIds', ids)}
          hint={draft.jingleEvery ? `Jeden z nich zahrá po každých ${draft.jingleEvery} skladbách.` : 'Jingle medzi skladbami sú vypnuté.'} />
      </>}

      {tab === 'rules' && (
        <div className="max-w-2xl">
          <div className="flex items-center justify-between gap-3 mb-3">
            <p className="text-xs text-gray-400">Kedy segment hrá. Pri prekrytí hrá vyššia priorita (Default má 0).</p>
            {editable && seg && canProgram(stream) && <button className="btn flex-shrink-0" onClick={() => setRule('new')}><FontAwesomeIcon icon={faPlus} /> Pridať pravidlo</button>}
          </div>
          {!seg ? <div className="empty bg-gray-900/40 rounded-lg">Najprv segment vytvor, potom mu pridáš pravidlá.</div>
            : sorted.length ? (
              <div className="space-y-1.5">
                {sorted.map((r) => {
                  const expired = r.expiresAt != null && r.expiresAt < now;
                  const can = editable && canProgram(r.stream);
                  return (
                    <div key={r.id} onClick={() => can && setRule(r)}
                      className={`flex items-center gap-3 p-3 bg-gray-700 rounded-lg ${can ? 'cursor-pointer hover:bg-gray-600' : ''} transition ${expired ? 'opacity-50' : ''}`}>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-white truncate">{r.name}<span className={r.stream === stream ? 'text-red-400 font-normal' : 'text-gray-400 font-normal'}> · /{r.stream}.mp3</span></div>
                        <div className="text-xs text-gray-400 truncate">
                          {ruleText(r)} · {r.repeat === 'once' ? (expired ? 'jednorazovo, skončilo' : 'jednorazovo') : `každý týždeň${r.expiresAt ? ` do ${new Date(r.expiresAt).toLocaleDateString('sk-SK')}` : ''}`}
                        </div>
                      </div>
                      <span className="text-sm font-bold text-orange-400">P{r.priority}</span>
                      {can && <FontAwesomeIcon icon={faPen} className="text-xs text-gray-400" />}
                    </div>
                  );
                })}
              </div>
            ) : <div className="empty bg-gray-900/40 rounded-lg">Zatiaľ žiadne pravidlo, segment nehrá.</div>}
        </div>
      )}

      {rule && seg && (
        <RuleDrawer rule={rule === 'new' ? undefined : rule} init={rule === 'new' ? { segmentId: seg.id } : undefined} segments={segs} lockSegment stream={stream}
          onClose={() => setRule(null)} onSaved={reload} />
      )}
    </Drawer>
  );
}

/**
 * Left: what is in the segment. Right: the library as a browser (folders, search, genre and tag filter), so you see
 * what there is to pick without leaving the drawer. Files dropped anywhere here are uploaded and added.
 */
function TrackPicker({ kind, all, chosen, editable, hint, onChange }: {
  kind: Track['kind']; all: Track[]; chosen: number[]; editable: boolean; hint: string; onChange: (ids: number[]) => void;
}) {
  const up = useUploader();
  const [extra, setExtra] = useState<Track[]>([]); // uploaded here, before the parent reloads the library
  const [dir, setDir] = useState('');
  const [q, setQ] = useState('');
  const [genre, setGenre] = useState('');
  const [tag, setTag] = useState('');
  const lib = useMemo(() => [...extra.filter((e) => !all.some((t) => t.id === e.id)), ...all], [all, extra]);
  const byId = useMemo(() => new Map(lib.map((t) => [t.id, t])), [lib]);
  const picked = chosen.map((id) => byId.get(id)).filter((t): t is Track => !!t);
  const inSeg = new Set(chosen);
  const total = picked.reduce((a, t) => a + t.durationSec, 0);
  const what = kind === 'song' ? 'skladby' : 'jingle';

  const genres = useMemo(() => [...new Set(lib.flatMap((t) => t.genres))].sort((a, b) => a.localeCompare(b)), [lib]);
  const tags = useMemo(() => [...new Set(lib.flatMap((t) => t.tags))].sort(), [lib]);
  const filtering = !!(q || genre || tag);
  const f = q.trim().toLowerCase();
  const inDir = (t: Track, p: string) => !p || t.folder === p || t.folder.startsWith(`${p}/`);
  const shown = lib.filter((t) => (filtering
    ? (!f || `${t.title} ${t.artist ?? ''} ${t.folder}`.toLowerCase().includes(f)) && (!genre || t.genres.includes(genre)) && (!tag || t.tags.includes(tag))
    : t.folder === dir));
  const subs = filtering ? [] : [...new Set(lib.filter((t) => t.folder !== dir && inDir(t, dir)).map((t) => t.folder.split('/').slice(0, dir ? dir.split('/').length + 1 : 1).join('/')))].sort();
  const add = (list: Track[]) => onChange([...chosen, ...list.filter((t) => !inSeg.has(t.id)).map((t) => t.id)]);
  const toggle = (t: Track) => onChange(inSeg.has(t.id) ? chosen.filter((id) => id !== t.id) : [...chosen, t.id]);
  const missing = shown.filter((t) => !inSeg.has(t.id));
  const drop = async (files: File[]) => {
    if (!editable || !files.length) return;
    const done = await up.upload(files, kind, dir);
    setExtra((e) => [...done, ...e]);
    onChange([...chosen, ...done.map((t) => t.id)]);
  };
  const empty = async () => {
    if (await confirmDialog({ title: `Odobrať všetkých ${picked.length} zo segmentu?`, text: 'V knižnici ostanú.', confirmLabel: 'Odobrať', danger: true })) onChange([]);
  };
  const pane = 'bg-gray-900/40 rounded-lg p-3 flex flex-col min-h-0 h-[calc(100vh-270px)] min-h-[320px]';

  const chosenPane = (
    <div className={pane}>
      <div className="flex items-center gap-2 mb-1 whitespace-nowrap">
        <h3 className="text-sm font-semibold text-white">V segmente</h3>
        <span className="text-xs text-gray-400">{picked.length}{kind === 'song' && ` · ${dur(total)}`}</span>
        <span className="flex-1" />
        {editable && picked.length > 0 && <button className="btn-ghost" onClick={empty}>Vyprázdniť</button>}
      </div>
      <p className="text-xs text-gray-500 mb-2">{hint}</p>
      <div className="flex-1 min-h-0 overflow-auto space-y-1 pr-1">
        {picked.map((t) => (
          <div key={t.id} className="flex items-center gap-2.5 px-2.5 py-2 bg-gray-700 rounded-lg">
            <PlayButton track={t} />
            <div className="min-w-0 flex-1">
              <div className="text-sm text-white truncate">{t.title}</div>
              {(t.artist || t.genres.length > 0) && <div className="text-xs text-gray-400 truncate">{[t.artist, ...t.genres].filter(Boolean).join(' · ')}</div>}
              <PreviewBar track={t} />
            </div>
            <span className="text-xs text-gray-400 tabular-nums">{dur(t.durationSec)}</span>
            {editable && <button className="btn-ghost hover:text-red-400" title="Odobrať" onClick={() => toggle(t)}><FontAwesomeIcon icon={faXmark} /></button>}
          </div>
        ))}
        {!picked.length && <div className="empty">{editable ? `Prázdne. Pridaj ${what} z knižnice vpravo alebo sem pusti súbory.` : 'Prázdne.'}</div>}
      </div>
    </div>
  );
  if (!editable) return <div className="max-w-2xl">{chosenPane}</div>;

  const parts = dir ? dir.split('/') : [];
  return (
    <DropZone onFiles={drop} label={`Pusti ${what}: nahrajú sa do „${dir || 'Knižnica'}“ a pridajú do segmentu`}>
      <UploadProgress items={up.items} />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {chosenPane}
        <div className={pane}>
          <div className="flex items-center gap-2 mb-2 whitespace-nowrap">
            <h3 className="text-sm font-semibold text-white">Knižnica</h3>
            <span className="text-xs text-gray-400">{lib.length} {kind === 'song' ? 'skladieb' : 'jinglov'}</span>
            <span className="flex-1" />
            {up.busy && <span className="text-xs text-gray-400">Nahrávam…</span>}
            <label className="btn-ghost"><FontAwesomeIcon icon={faUpload} /> Nahrať
              <input type="file" accept="audio/*" multiple hidden onChange={(e) => { drop([...(e.target.files ?? [])]); e.target.value = ''; }} />
            </label>
          </div>
          <SearchBox value={q} onChange={setQ} placeholder="Hľadať názov, interpreta, priečinok…" />
          <div className="grid grid-cols-2 gap-2 mt-2">
            <Select small icon={faGuitar} value={genre} onChange={setGenre} options={[{ value: '', label: 'Všetky žánre' }, ...genres.map((g) => ({ value: g, label: g }))]} />
            <Select small icon={faHashtag} value={tag} onChange={setTag} options={[{ value: '', label: 'Všetky tagy' }, ...tags.map((g) => ({ value: g, label: `#${g}` }))]} />
          </div>

          <div className="flex items-center gap-1.5 mt-3 mb-1.5 text-xs min-h-[26px]">
            {filtering ? <span className="text-gray-400 flex-1">{shown.length} nájdených</span> : (
              <div className="flex items-center gap-1.5 flex-1 min-w-0 overflow-hidden whitespace-nowrap">
                <button className={parts.length ? 'text-gray-400 hover:text-white' : 'text-white font-medium'} onClick={() => setDir('')}>Knižnica</button>
                {parts.map((p, i) => (
                  <span key={i} className="flex items-center gap-1.5 min-w-0">
                    <FontAwesomeIcon icon={faChevronRight} className="text-[8px] text-gray-600" />
                    <button className={`truncate ${i === parts.length - 1 ? 'text-white font-medium' : 'text-gray-400 hover:text-white'}`} onClick={() => setDir(parts.slice(0, i + 1).join('/'))}>{p}</button>
                  </span>
                ))}
              </div>
            )}
            {missing.length > 0 && <button className="btn-ghost text-red-300 hover:text-white flex-shrink-0" onClick={() => add(missing)}><FontAwesomeIcon icon={faPlus} /> Pridať zobrazené ({missing.length})</button>}
          </div>

          <div className="flex-1 min-h-0 overflow-auto space-y-1 pr-1">
            {subs.map((p) => {
              const inside = lib.filter((t) => inDir(t, p));
              const left = inside.filter((t) => !inSeg.has(t.id));
              return (
                <div key={p} className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-gray-700/60 cursor-pointer" onClick={() => setDir(p)}>
                  <span className="w-7 flex justify-center"><FontAwesomeIcon icon={faFolder} className="text-yellow-500/80" /></span>
                  <span className="flex-1 min-w-0 truncate text-sm text-white">{p.split('/').pop()}</span>
                  <span className="text-xs text-gray-400">{inside.length}</span>
                  {left.length > 0
                    ? <button className="btn-ghost" title="Pridať celý priečinok" onClick={(e) => { e.stopPropagation(); add(left); }}><FontAwesomeIcon icon={faPlus} /> všetko</button>
                    : <FontAwesomeIcon icon={faCheck} className="text-xs text-green-400 px-2" />}
                </div>
              );
            })}
            {shown.map((t) => {
              const on = inSeg.has(t.id);
              return (
                <div key={t.id} className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg cursor-pointer transition ${on ? 'bg-red-500/10' : 'hover:bg-gray-700/60'}`} onClick={() => toggle(t)}>
                  <PlayButton track={t} />
                  <KindIcon kind={t.kind} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-white truncate">{t.title}</div>
                    <div className="text-xs text-gray-400 truncate">{[t.artist, ...t.genres, ...t.tags.map((x) => `#${x}`), filtering && (t.folder || 'Knižnica')].filter(Boolean).join(' · ') || '—'}</div>
                    <PreviewBar track={t} />
                  </div>
                  <span className="text-xs text-gray-400 tabular-nums">{dur(t.durationSec)}</span>
                  <span className={`w-6 h-6 rounded-md flex items-center justify-center text-[10px] flex-shrink-0 ${on ? 'bg-red-600 text-white' : 'bg-gray-700 text-gray-300'}`}><FontAwesomeIcon icon={on ? faCheck : faPlus} /></span>
                </div>
              );
            })}
            {!subs.length && !shown.length && <div className="empty">{filtering ? 'Nič sa nenašlo.' : `V tomto priečinku nie sú žiadne ${what}. Pusti sem súbory a nahrajú sa.`}</div>}
          </div>
        </div>
      </div>
    </DropZone>
  );
}
