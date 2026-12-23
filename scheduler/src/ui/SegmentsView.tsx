'use client';
// One mountpoint's segments as cards: its Default, the ones scheduled on it, and the rest.
// A card opens the segment in a drawer: its tracks (picked from a library browser right there), jingles and rules.
// A Zostava is a segment whose slots play in a fixed order (N songs from a segment, a jingle, a fixed file …); it sits
// among the segments, is scheduled the same way, and its drawer has the slot list instead of the song/jingle tabs.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faPlus, faTrash, faPen, faXmark, faCalendarDays, faMusic, faBell, faTowerBroadcast, faFolder, faChevronRight, faCheck, faUpload, faGuitar, faHashtag, faLock,
  faListOl, faShuffle, faRotate, faFlagCheckered, faGripVertical, faLayerGroup, faFilter, faLink, faLinkSlash, faHourglassHalf, faRotateLeft, faUser,
} from '@fortawesome/free-solid-svg-icons';
import { api, dateSk, dur, prioText, ruleText, timeLeft, type Rule, type SegFolder, type Segment, type Slot, type Track } from './api';
import { FilterBar } from './kit';
import { useLive } from './live';
import { streamCrumbs, useNav } from './nav';
import { DropZone, UploadProgress, usePreventWindowDrop, useUploader } from './upload';
import { PlayButton, PreviewBar } from './preview';
import { Checkbox, COLORS, ColorField, Drawer, Field, KindIcon, NumberField, SearchBox, Segmented, Select, TRACK_KINDS, TrackTitle, kindInfo } from './controls';
import { confirmDialog, toast } from './dialogs';
import RuleDrawer from './RuleDrawer';

type Mode = Segment['orderMode'];
type Draft = Pick<Segment, 'name' | 'color' | 'jingleEvery' | 'startJingleId' | 'endJingleId' | 'songIds' | 'jingleIds' | 'seqLoop' | 'slots' | 'expireDays' | 'expireTo' | 'folders' | 'dupHidden' | 'webHidden'>;
type Added = Segment['added'];
/** Songs and jingles added by hand; the ones from a linked folder come and go with the folder. */
const byHand = (s: Segment, list: number[]) => list.filter((id) => !s.added[id]?.via);
const draftOf = (s: Segment | null): Draft => s
  ? { name: s.name, color: s.color, jingleEvery: s.jingleEvery, startJingleId: s.startJingleId, endJingleId: s.endJingleId, songIds: byHand(s, s.songIds), jingleIds: byHand(s, s.jingleIds), seqLoop: s.seqLoop, slots: s.slots, expireDays: s.expireDays, expireTo: s.expireTo, folders: s.folders, dupHidden: s.dupHidden, webHidden: s.webHidden }
  : { name: '', color: COLORS[Math.floor(Math.random() * (COLORS.length - 2))], jingleEvery: 3, startJingleId: null, endJingleId: null, songIds: [], jingleIds: [], seqLoop: true, slots: [], expireDays: 0, expireTo: null, folders: [], dupHidden: false, webHidden: false };

/**
 * Someone else saved the segment while it is open here: their version, plus what was changed here and not saved yet.
 * Lists are merged item by item, so two people adding songs at once both keep theirs.
 */
function mergeDraft(base: Draft, mine: Draft, theirs: Draft): Draft {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const list = <T,>(b: T[], m: T[], t: T[]) => {
    const k = (x: T) => JSON.stringify(x);
    const was = new Set(b.map(k)), now = new Set(m.map(k)), there = new Set(t.map(k));
    return [...t.filter((x) => now.has(k(x)) || !was.has(k(x))), ...m.filter((x) => !was.has(k(x)) && !there.has(k(x)))];
  };
  const out = { ...theirs } as Record<string, unknown>;
  for (const key of Object.keys(theirs) as (keyof Draft)[]) if (!same(mine[key], base[key])) out[key] = mine[key];
  return { ...(out as Draft), songIds: list(base.songIds, mine.songIds, theirs.songIds), jingleIds: list(base.jingleIds, mine.jingleIds, theirs.jingleIds), folders: list(base.folders, mine.folders, theirs.folders) };
}

const isZostava = (s: Segment | null | undefined) => s?.orderMode === 'sequence';

/** Known length of a Zostava's fixed files, and whether segment slots make the rest open-ended. */
function zostavaLength(slots: Slot[], durOf: Map<number, number>) {
  const fixed = slots.reduce((a, x) => a + (x.type === 'track' && x.trackId ? durOf.get(x.trackId) ?? 0 : 0), 0);
  return { fixed, open: slots.some((x) => x.type === 'segment') };
}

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
  useLive(['library', 'segments', 'calendar'], load);

  const durOf = useMemo(() => new Map(tracks.map((t) => [t.id, t.durationSec])), [tracks]);
  const segName = useMemo(() => new Map(segs.map((s) => [s.id, s.name])), [segs]);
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
        <SearchBox value={q} onChange={setQ} placeholder="Hľadať blok…" className="py-1.5 px-2.5 text-xs w-48" />
        <button className="btn" onClick={() => nav.go({ view: 'calendar', stream })}><FontAwesomeIcon icon={faCalendarDays} /> Kalendár</button>
        <button className="btn-primary py-1.5 text-xs" onClick={() => setOpen('new')}><FontAwesomeIcon icon={faPlus} /> Nový blok</button>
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
                  const len = zostavaLength(s.slots, durOf);
                  return (
                    <button key={s.id} onClick={() => setOpen(s.id)}
                      className="group text-left bg-gray-800 hover:bg-gray-700/70 rounded-lg p-4 pl-5 relative overflow-hidden transition">
                      <span className="absolute inset-y-0 left-0 w-1.5" style={{ background: s.color }} />
                      <div className="flex items-center gap-2">
                        <span className="flex-1 min-w-0 text-sm font-semibold text-white truncate">{s.name}</span>
                        <FontAwesomeIcon icon={faPen} className="text-[11px] text-gray-500 opacity-0 group-hover:opacity-100 transition" />
                      </div>
                      <div className="flex items-center gap-3 mt-1.5 text-xs text-gray-400 whitespace-nowrap">
                        {isZostava(s) ? <>
                          <span title="Zostava: sloty hrajú v poradí"><FontAwesomeIcon icon={faListOl} className="mr-1.5 text-[10px]" />Zostava · {s.slots.length} {s.slots.length === 1 ? 'slot' : s.slots.length < 5 && s.slots.length ? 'sloty' : 'slotov'}{!len.open && len.fixed > 0 && ` · ${dur(len.fixed)}`}</span>
                          <span title={s.seqLoop ? 'Po poslednom slote začne odznova' : 'Po poslednom slote skončí'}><FontAwesomeIcon icon={s.seqLoop ? faRotate : faFlagCheckered} className="mr-1.5 text-[10px]" />{s.seqLoop ? 'dookola' : 'raz'}</span>
                        </> : <>
                          <span><FontAwesomeIcon icon={faMusic} className="mr-1.5 text-[10px]" />{s.songIds.length} · {dur(total)}</span>
                          <span><FontAwesomeIcon icon={faBell} className="mr-1.5 text-[10px] text-orange-400/80" />{s.jingleIds.length}</span>
                        </>}
                        {!s.isDefault && s.ownerName && <span className="truncate ml-auto text-gray-500">{s.ownerName}</span>}
                      </div>
                      {!s.isDefault && (
                        <div className="mt-3 pt-3 border-t border-gray-700/70 space-y-1">
                          {mine.slice(0, 3).map((r) => (
                            <div key={r.id} className="flex items-center gap-2 text-xs text-gray-300 whitespace-nowrap">
                              <FontAwesomeIcon icon={faTowerBroadcast} className="text-[10px] text-gray-500" />
                              <span className="truncate flex-1">{ruleText(r)}</span>
                              <span className="font-bold text-orange-400">{prioText(r)}</span>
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
        <SegmentDrawer key={open} seg={seg} segs={segs} segName={segName} tracks={tracks} rules={seg ? rules.filter((r) => r.segmentId === seg.id) : []} stream={stream}
          reload={load} onCreated={(id) => setOpen(id)} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

function SegmentDrawer({ seg, segs, segName, tracks, rules, stream, reload, onCreated, onClose }: {
  seg: Segment | null; segs: Segment[]; segName: Map<number, string>; tracks: Track[]; rules: Rule[]; stream: string;
  reload: () => Promise<void>; onCreated: (id: number) => void; onClose: () => void;
}) {
  const nav = useNav();
  const me = nav.me;
  const editable = !seg || me.manageAll || seg.ownerId === me.id || (seg.isDefault && !!nav.streams.find((s) => s.defaultSegmentId === seg.id)?.canEditDefault);
  const canProgram = (name: string) => !!nav.streams.find((s) => s.name === name)?.canProgram;
  const [mode, setMode] = useState<Mode>(seg?.orderMode ?? 'shuffle'); // chosen when creating, fixed after
  const zostava = mode === 'sequence';
  const [draft, setDraft] = useState<Draft>(() => draftOf(seg));
  const [saved, setSaved] = useState<Draft>(draft);
  const [tab, setTab] = useState<'song' | 'jingle' | 'slots' | 'rules'>(zostava ? 'slots' : 'song');
  const [busy, setBusy] = useState(false);
  const [rule, setRule] = useState<Rule | 'new' | null>(null);
  useEffect(() => {
    if (!seg) return;
    const theirs = draftOf(seg);
    if (JSON.stringify(theirs) === JSON.stringify(saved)) return;
    setDraft((d) => mergeDraft(saved, d, theirs));
    setSaved(theirs);
  }, [seg]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  // a segment's song pool takes music and recordings (a talk show, the news); jingles stay apart
  const songs = useMemo(() => tracks.filter((t) => t.kind !== 'jingle'), [tracks]);
  const jingles = useMemo(() => tracks.filter((t) => t.kind === 'jingle'), [tracks]);
  const count = (role: 'song' | 'jingle') => new Set([...draft[role === 'song' ? 'songIds' : 'jingleIds'], ...folderTracks(role === 'song' ? songs : jingles, draft.folders, role, seg).keys()]).size;
  const pickerProps = (role: 'song' | 'jingle') => ({ seg, folders: draft.folders, onFolders: (v: SegFolder[]) => set('folders', v), role });
  const targets = segs.filter((s) => s.id !== seg?.id && s.orderMode === 'shuffle' && (me.manageAll || s.ownerId === me.id || s.id === draft.expireTo));
  const isDefault = !!seg?.isDefault;
  const noun = zostava ? 'zostava' : 'blok';
  const Noun = zostava ? 'Zostava' : 'Blok';

  const pickMode = (m: Mode) => { setMode(m); setTab(m === 'sequence' ? 'slots' : 'song'); };
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...draft, name: draft.name.trim() || (zostava ? 'Nová zostava' : 'Nový blok'), ...(!seg && { orderMode: mode }) };
      const s = await api<Segment>(seg ? `/api/segments/${seg.id}` : '/api/segments', { method: seg ? 'PUT' : 'POST', json: body });
      const d = draftOf(s);
      setDraft(d); setSaved(d);
      await reload();
      toast(zostava ? (seg ? 'Zostava uložená.' : 'Zostava vytvorená.') : (seg ? 'Blok uložený.' : 'Blok vytvorený.'));
      if (!seg) onCreated(s.id);
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  const close = async () => {
    if (!dirty || await confirmDialog({ title: 'Zahodiť neuložené zmeny?', text: zostava ? 'Zmeny v tejto zostave sa neuložia.' : 'Zmeny v tomto bloku sa neuložia.', confirmLabel: 'Zahodiť', danger: true })) onClose();
  };
  const remove = async () => {
    if (!seg || !await confirmDialog({
      title: `Zmazať ${zostava ? 'zostavu' : 'blok'} „${seg.name}“?`,
      text: `Zmažú sa aj ${zostava ? 'jej' : 'jeho'} pravidlá${zostava ? '' : ' a sloty zostáv, ktoré z neho hrajú'}. Skladby v knižnici ostanú.`, danger: true,
    })) return;
    try { await api(`/api/segments/${seg.id}`, { method: 'DELETE' }); await reload(); toast(zostava ? 'Zostava zmazaná.' : 'Blok zmazaný.'); onClose(); } catch (e) { toast((e as Error).message, 'err'); }
  };
  const jingleOptions = [{ value: 0, label: '— žiadny —' }, ...jingles.map((j) => ({ value: j.id, label: j.title, hint: dur(j.durationSec) }))];
  const sorted = [...rules].sort((a, b) => Number(b.stream === stream) - Number(a.stream === stream));
  const now = Date.now();

  return (
    <Drawer width={1040} onClose={close}
      title={seg ? (isDefault ? `Default · /${seg.defaultOf ?? '?'}.mp3` : Noun) : zostava ? 'Nová zostava' : 'Nový blok'}
      subtitle={isDefault ? 'hrá 24/7 pod všetkými pravidlami' : seg ? `vlastník: ${seg.ownerName ?? '—'}` : zostava ? 'pomenuj ju, poskladaj sloty v poradí a ulož' : 'pomenuj ho, vyber skladby a ulož'}
      footer={editable ? <>
        <button className="btn-primary py-1.5 text-xs" disabled={busy || (!!seg && !dirty)} onClick={save}>{seg ? 'Uložiť' : zostava ? 'Vytvoriť zostavu' : 'Vytvoriť blok'}</button>
        {dirty && seg && <button className="btn-ghost" onClick={() => setDraft(saved)}>Zrušiť zmeny</button>}
        {dirty && <span className="text-xs text-orange-400">neuložené zmeny</span>}
        <span className="flex-1" />
        {seg && !isDefault && <button className="btn-ghost hover:text-red-400" onClick={remove}><FontAwesomeIcon icon={faTrash} /> Zmazať {zostava ? 'zostavu' : 'blok'}</button>}
      </> : <span className="text-xs text-gray-400"><FontAwesomeIcon icon={faLock} className="mr-2" />{zostava ? 'Túto zostavu' : 'Tento blok'} môže meniť len vlastník alebo správca.</span>}>

      {!seg && (
        <div className="flex items-center gap-3 flex-wrap mb-3">
          <Segmented value={mode} onChange={pickMode} options={[
            { value: 'shuffle', label: 'Blok · náhodne', icon: faShuffle },
            { value: 'sequence', label: 'Zostava · v poradí', icon: faListOl },
          ]} />
          <span className="text-xs text-gray-500">{zostava
            ? 'Sloty hrajú presne v poradí: napr. 1 skladba z Novinky, 1 z Ado mixu, jingle, správy… Hodí sa aj na DJ set alebo nahraté podujatie.'
            : 'Skladby hrajú náhodne, jingle po každých pár skladbách.'}</span>
        </div>
      )}

      <div className="flex items-center gap-3 flex-wrap mb-3">
        <ColorField value={draft.color} disabled={!editable} onChange={(v) => set('color', v)} />
        <input className="field text-base font-semibold flex-1 min-w-[200px]" placeholder={zostava ? 'Názov zostavy' : 'Názov bloku'} autoFocus={!seg} maxLength={60}
          value={draft.name} disabled={!editable || isDefault} onChange={(e) => set('name', e.target.value)} />
        <Checkbox checked={!draft.webHidden} disabled={!editable} onChange={(v) => set('webHidden', !v)} label={<span title="Či prehrávač na webe ukazuje názov tohto bloku">Názov na webe</span>} />
        <Segmented value={tab} onChange={setTab} options={[
          ...(zostava
            ? [{ value: 'slots' as const, label: `Poradie · ${draft.slots.length}`, icon: faListOl }]
            : [{ value: 'song' as const, label: `Skladby · ${count('song')}`, icon: faMusic }, { value: 'jingle' as const, label: `Jingle · ${count('jingle')}`, icon: faBell }]),
          ...(isDefault ? [] : [{ value: 'rules' as const, label: `Vysielanie · ${rules.length}`, icon: faTowerBroadcast }]),
        ]} />
      </div>

      {tab === 'song' && <>
        <div className="flex items-center gap-2 flex-wrap mb-3 px-3 py-2 bg-gray-900/40 rounded-lg text-xs text-gray-400">
          <FontAwesomeIcon icon={faHourglassHalf} className={draft.expireDays ? 'text-red-400' : 'text-gray-500'} />
          <span>Skladba vypadne po</span>
          <NumberField className="w-36" value={draft.expireDays} min={0} max={3650} suffix="dňoch" disabled={!editable} onChange={(v) => set('expireDays', v)} />
          {draft.expireDays > 0 ? <>
            <span>a</span>
            <Select small className="w-56" value={draft.expireTo ?? 0} disabled={!editable} onChange={(v) => set('expireTo', v || null)}
              options={[{ value: 0, label: 'ide preč' }, ...targets.map((s) => ({ value: s.id, label: `presunie sa do: ${s.name}` }))]} />
          </> : <span>(0 = nikdy)</span>}
          <span className="flex-1" />
          <Checkbox checked={draft.dupHidden} disabled={!editable} onChange={(v) => set('dupHidden', v)} label={<span title="Keď niekto nahrá skladbu, ktorá tu už je, názov tohto bloku sa neukáže">Skryť pri duplikátoch</span>} />
        </div>
        <TrackPicker key="song" kind="song" {...pickerProps('song')} expireDays={draft.expireDays} all={songs} chosen={draft.songIds} editable={editable} onChange={(ids) => set('songIds', ids)}
          hint="Hrajú náhodne: najprv nehrané, potom tie, čo hrali najdávnejšie." />
      </>}

      {tab === 'jingle' && <>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3 p-3 bg-gray-900/40 rounded-lg">
          <Field label="Jingle po každých … skladbách (0 = nikdy)"><NumberField value={draft.jingleEvery} min={0} max={50} disabled={!editable} onChange={(v) => set('jingleEvery', v)} /></Field>
          <Field label="Úvodný jingle"><Select value={draft.startJingleId ?? 0} options={jingleOptions} disabled={!editable} onChange={(v) => set('startJingleId', v || null)} /></Field>
          <Field label="Záverečný jingle"><Select value={draft.endJingleId ?? 0} options={jingleOptions} disabled={!editable} onChange={(v) => set('endJingleId', v || null)} /></Field>
        </div>
        <TrackPicker key="jingle" kind="jingle" {...pickerProps('jingle')} expireDays={0} all={jingles} chosen={draft.jingleIds} editable={editable} onChange={(ids) => set('jingleIds', ids)}
          hint={draft.jingleEvery ? `Jeden z nich zahrá po každých ${draft.jingleEvery} skladbách.` : 'Jingle medzi skladbami sú vypnuté.'} />
      </>}

      {tab === 'slots' && (
        <SlotEditor slots={draft.slots} loop={draft.seqLoop} segs={segs.filter((s) => s.orderMode === 'shuffle' && s.id !== seg?.id)} segName={segName}
          tracks={tracks} editable={editable} onChange={(v) => set('slots', v)} onLoop={(v) => set('seqLoop', v)} />
      )}

      {tab === 'rules' && (
        <div className="max-w-2xl">
          <div className="flex items-center justify-between gap-3 mb-3">
            <p className="text-xs text-gray-400">Kedy {noun} hrá. Pri prekrytí hrá vyššia priorita (Default má 0).</p>
            {editable && seg && canProgram(stream) && <button className="btn flex-shrink-0" onClick={() => setRule('new')}><FontAwesomeIcon icon={faPlus} /> Pridať pravidlo</button>}
          </div>
          {!seg ? <div className="empty bg-gray-900/40 rounded-lg">Najprv {zostava ? 'zostavu' : 'blok'} vytvor, potom {zostava ? 'jej' : 'mu'} pridáš pravidlá.</div>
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
                      <span className="text-sm font-bold text-orange-400 whitespace-nowrap">{prioText(r)}</span>
                      {can && <FontAwesomeIcon icon={faPen} className="text-xs text-gray-400" />}
                    </div>
                  );
                })}
              </div>
            ) : <div className="empty bg-gray-900/40 rounded-lg">Zatiaľ žiadne pravidlo, {noun} nehrá.</div>}
        </div>
      )}

      {rule && seg && (
        <RuleDrawer rule={rule === 'new' ? undefined : rule} init={rule === 'new' ? { segmentId: seg.id } : undefined} segments={segs} lockSegment stream={stream}
          onClose={() => setRule(null)} onSaved={reload} />
      )}
    </Drawer>
  );
}

const under = (folder: string, root: string) => folder === root || folder.startsWith(`${root}/`);

/**
 * Tracks that are in the segment through its linked folders → which folder. For a saved link the server's list counts
 * (it leaves out songs the age rule already took out); a link made just now shows everything in the folder.
 */
function folderTracks(lib: Track[], folders: SegFolder[], role: 'song' | 'jingle', seg: Segment | null): Map<number, string> {
  const m = new Map<number, string>();
  for (const f of folders) {
    if (f.role !== role) continue;
    const known = !!seg?.folders.some((x) => x.role === role && x.folder === f.folder);
    for (const t of lib) if (under(t.folder, f.folder) && !m.has(t.id) && (!known || seg!.added[t.id])) m.set(t.id, f.folder);
  }
  return m;
}

/** When a song leaves by the age rule: time left in red, the date under it. */
function Leaves({ at }: { at: number }) {
  return (
    <span className="flex-shrink-0 text-right whitespace-nowrap leading-tight" title="Kedy skladba vypadne z bloku">
      <span className="block text-xs font-medium text-red-400">{timeLeft(at - Date.now())}</span>
      <span className="block text-[10px] text-gray-500">{dateSk(at)}</span>
    </span>
  );
}

interface Expired { id: number; trackId: number; at: number; to: string | null }

const pane = 'bg-gray-900/40 rounded-lg p-3 flex flex-col min-h-0 h-[calc(100vh-270px)] min-h-[320px]';
// the same, below the "Z bloku / Pevný súbor" switch
const paneShort = 'bg-gray-900/40 rounded-lg p-3 flex flex-col min-h-0 h-[calc(100vh-316px)] min-h-[280px]';

/**
 * Left: what is in the segment. Right: the library as a browser (folders, search, genre and tag filter), so you see
 * what there is to pick without leaving the drawer. Files dropped anywhere here are uploaded and added.
 */
function TrackPicker({ kind, all, chosen, editable, hint, onChange, seg, folders, onFolders, role, expireDays }: {
  seg: Segment | null; folders: SegFolder[]; onFolders: (v: SegFolder[]) => void; role: 'song' | 'jingle'; expireDays: number;
  kind: 'song' | 'jingle'; all: Track[]; chosen: number[]; editable: boolean; hint: string; onChange: (ids: number[]) => void;
}) {
  const up = useUploader();
  const [extra, setExtra] = useState<Track[]>([]); // uploaded here, before the parent reloads the library
  const [dir, setDir] = useState('');
  const [kf, setKf] = useState<Track['kind'] | ''>('');
  const lib = useMemo(() => [...extra.filter((e) => !all.some((t) => t.id === e.id)), ...all], [all, extra]);
  const byId = useMemo(() => new Map(lib.map((t) => [t.id, t])), [lib]);
  const picked = chosen.map((id) => byId.get(id)).filter((t): t is Track => !!t);
  const linked = useMemo(() => folderTracks(lib, folders, role, seg), [lib, folders, role, seg]);
  const mine = new Set(chosen);
  const inSeg = new Set([...chosen, ...linked.keys()]);
  const total = [...inSeg].reduce((a, id) => a + (byId.get(id)?.durationSec ?? 0), 0);
  const roots = folders.filter((x) => x.role === role).map((x) => x.folder);
  const [openFolder, setOpenFolder] = useState<string | null>(null);
  const [gone, setGone] = useState<Expired[]>([]);
  const [showGone, setShowGone] = useState(false);
  useEffect(() => {
    if (seg && role === 'song') api<{ expired: Expired[] }>(`/api/segments/${seg.id}`).then((r) => setGone(r.expired)).catch(() => {});
  }, [seg, role]);
  const leavesAt = (id: number) => (seg?.added[id]?.at ?? Date.now()) + expireDays * 86_400_000;
  const link = (p: string) => onFolders(roots.includes(p) ? folders.filter((x) => x.role !== role || x.folder !== p) : [...folders, { folder: p, role }]);
  const what = kind === 'song' ? 'skladby' : 'jingle';

  const toggle = (t: Track) => !mine.has(t.id) && linked.has(t.id)
    ? toast(`Je tu cez priečinok „${linked.get(t.id)}“. Odpoj priečinok alebo ju z neho presuň.`, 'err')
    : onChange(mine.has(t.id) ? chosen.filter((id) => id !== t.id) : [...chosen, t.id]);
  const drop = async (files: File[]) => {
    if (!editable || !files.length) return;
    const done = await up.upload(files, kf || kind, dir);
    setExtra((e) => [...done, ...e]);
    onChange([...new Set([...chosen, ...done.filter((t) => !roots.some((r) => under(t.folder, r))).map((t) => t.id)])]); // a linked folder brings its own
  };
  const empty = async () => {
    if (await confirmDialog({ title: `Odobrať všetkých ${inSeg.size} z bloku?`, text: roots.length ? 'V knižnici ostanú. Odpoja sa aj priečinky.' : 'V knižnici ostanú.', confirmLabel: 'Odobrať', danger: true })) { onChange([]); onFolders(folders.filter((x) => x.role !== role)); }
  };

  const row = (t: Track, viaFolder = false) => (
    <div key={t.id} className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg ${viaFolder ? 'bg-gray-700/50 ml-6' : 'bg-gray-700'}`}>
      <PlayButton track={t} />
      {t.kind === 'recording' && <KindIcon kind={t.kind} />}
      <div className="min-w-0 flex-1">
        <TrackTitle track={t} />
        {(t.artist || t.genres.length > 0) && <div className="text-xs text-gray-400 truncate">{[t.artist, ...t.genres].filter(Boolean).join(' · ')}</div>}
        <PreviewBar track={t} />
      </div>
      {expireDays > 0 && <Leaves at={leavesAt(t.id)} />}
      <span className="text-xs text-gray-400 tabular-nums">{dur(t.durationSec)}</span>
      {editable && !viaFolder && <button className="btn-ghost hover:text-red-400" title="Odobrať" onClick={() => toggle(t)}><FontAwesomeIcon icon={faXmark} /></button>}
    </div>
  );
  const folderRow = (p: string) => {
    const inside = lib.filter((t) => linked.get(t.id) === p && !mine.has(t.id));
    const open = openFolder === p;
    return (
      <div key={p} className="space-y-1">
        <div className="flex items-center gap-2.5 px-2.5 py-2 bg-gray-700 rounded-lg cursor-pointer" onClick={() => setOpenFolder(open ? null : p)}>
          <span className="w-7 flex justify-center"><FontAwesomeIcon icon={faFolder} className="text-yellow-500/80" /></span>
          <div className="min-w-0 flex-1">
            <div className="text-sm text-white truncate">{p.split('/').pop()}</div>
            <div className="text-xs text-gray-400 truncate"><FontAwesomeIcon icon={faLink} className="mr-1.5 text-[10px]" />prepojený priečinok · {inside.length}{p.includes('/') && ` · ${p}`}</div>
          </div>
          <span className="text-xs text-gray-400 tabular-nums">{dur(inside.reduce((a, t) => a + t.durationSec, 0))}</span>
          <FontAwesomeIcon icon={faChevronRight} className={`text-[10px] text-gray-500 transition ${open ? 'rotate-90' : ''}`} />
          {editable && <button className="btn-ghost hover:text-red-400" title="Odpojiť priečinok" onClick={(e) => { e.stopPropagation(); link(p); }}><FontAwesomeIcon icon={faXmark} /></button>}
        </div>
        {open && inside.map((t) => row(t, true))}
      </div>
    );
  };
  const goneRow = (x: Expired) => {
    const t = byId.get(x.trackId);
    return t && (
      <div key={x.id} className="flex items-center gap-2.5 px-2.5 py-2 bg-gray-700/50 rounded-lg">
        <PlayButton track={t} />
        <div className="min-w-0 flex-1">
          <TrackTitle track={t} />
          <div className="text-xs text-gray-400 truncate">{[t.artist, x.to ? `presunutá do: ${x.to}` : 'vypadla'].filter(Boolean).join(' · ')}</div>
        </div>
        <span className="text-xs text-gray-500 tabular-nums">{dateSk(x.at)}</span>
        {editable && !inSeg.has(t.id) && <button className="btn-ghost" title="Vrátiť do bloku" onClick={() => onChange([...chosen, t.id])}><FontAwesomeIcon icon={faRotateLeft} /></button>}
      </div>
    );
  };

  const chosenPane = (
    <div className={pane}>
      <div className="flex items-center gap-2 mb-1 whitespace-nowrap">
        <h3 className="text-sm font-semibold text-white">V bloku</h3>
        <span className="text-xs text-gray-400">{inSeg.size}{kind === 'song' && ` · ${dur(total)}`}</span>
        <span className="flex-1" />
        {gone.length > 0 && <button className={`btn-ghost ${showGone ? '!text-white bg-gray-700' : ''}`} onClick={() => setShowGone(!showGone)}><FontAwesomeIcon icon={faHourglassHalf} /> Vypadnuté · {gone.length}</button>}
        {editable && !showGone && inSeg.size > 0 && <button className="btn-ghost" onClick={empty}>Vyprázdniť</button>}
      </div>
      <p className="text-xs text-gray-500 mb-2">{hint}</p>
      <div className="flex-1 min-h-0 overflow-auto space-y-1 pr-1">
        {showGone && gone.length > 0 ? gone.map(goneRow) : <>{roots.map(folderRow)}{picked.map((t) => row(t))}</>}
        {!picked.length && !roots.length && !showGone && <div className="empty">{editable ? `Prázdne. Pridaj ${what} z knižnice vpravo alebo sem pusti súbory.` : 'Prázdne.'}</div>}
      </div>
    </div>
  );
  if (!editable) return <div className="max-w-2xl">{chosenPane}</div>;

  return (
    <DropZone onFiles={drop} label={`Pusti ${what}: nahrajú sa do „${dir || 'Knižnica'}“ a pridajú do bloku`}>
      <UploadProgress items={up.items} />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {chosenPane}
        <LibraryPane lib={lib} dir={dir} setDir={setDir} kf={kf} setKf={setKf} busy={up.busy} what={what}
          links={roots} onLink={link} isOn={(t) => inSeg.has(t.id)} onPick={toggle} onPickMany={(list) => onChange([...chosen, ...list.filter((t) => !inSeg.has(t.id)).map((t) => t.id)])} onFiles={drop} />
      </div>
    </DropZone>
  );
}

/**
 * The library browser on the right of the track pickers. `multi`: a file may be picked more than once (Zostava),
 * so a click always adds and rows show how many times they are in; otherwise a click toggles.
 */
function LibraryPane({ lib, dir, setDir, kf, setKf, busy, what, multi, short, links, onLink, isOn, count, onPick, onPickMany, onFiles }: {
  /** folders linked to the segment, and the switch for one */
  links?: string[]; onLink?: (folder: string) => void;
  lib: Track[]; dir: string; setDir: (d: string) => void; kf: Track['kind'] | ''; setKf: (k: Track['kind'] | '') => void; busy: boolean; what: string;
  multi?: boolean; short?: boolean; isOn: (t: Track) => boolean; count?: (t: Track) => number; onPick: (t: Track) => void; onPickMany: (list: Track[]) => void; onFiles: (files: File[]) => void;
}) {
  const [q, setQ] = useState('');
  const [genre, setGenre] = useState('');
  const [tag, setTag] = useState('');
  const [who, setWho] = useState('');
  const people = useMemo(() => [...new Map(lib.filter((t) => t.uploadedBy).map((t) => [t.uploadedBy!, t.uploaderName ?? '?']))].sort((a, b) => a[1].localeCompare(b[1])), [lib]);
  const kinds = useMemo(() => TRACK_KINDS.filter((k) => lib.some((t) => t.kind === k.value)), [lib]);
  const pool = useMemo(() => (kf ? lib.filter((t) => t.kind === kf) : lib), [lib, kf]);
  const genres = useMemo(() => [...new Set(pool.flatMap((t) => t.genres))].sort((a, b) => a.localeCompare(b)), [pool]);
  const tags = useMemo(() => [...new Set(pool.flatMap((t) => t.tags))].sort(), [pool]);
  const filtering = !!(q || genre || tag || who);
  const f = q.trim().toLowerCase();
  const inDir = (t: Track, p: string) => !p || t.folder === p || t.folder.startsWith(`${p}/`);
  const shown = pool.filter((t) => (filtering
    ? (!f || `${t.title} ${t.artist ?? ''} ${t.folder}`.toLowerCase().includes(f)) && (!genre || t.genres.includes(genre)) && (!tag || t.tags.includes(tag)) && (!who || t.uploadedBy === who)
    : t.folder === dir));
  const subs = filtering ? [] : [...new Set(pool.filter((t) => t.folder !== dir && inDir(t, dir)).map((t) => t.folder.split('/').slice(0, dir ? dir.split('/').length + 1 : 1).join('/')))].sort();
  const missing = shown.filter((t) => !isOn(t));
  const parts = dir ? dir.split('/') : [];

  return (
    <div className={short ? paneShort : pane}>
      <div className="flex items-center gap-2 mb-2 whitespace-nowrap">
        <h3 className="text-sm font-semibold text-white">Knižnica</h3>
        <span className="text-xs text-gray-400">{pool.length}</span>
        <span className="flex-1" />
        {busy && <span className="text-xs text-gray-400">Nahrávam…</span>}
        <label className="btn-ghost" title={kf ? `Nahrá sa ako: ${kindInfo(kf).label.toLowerCase()}` : undefined}><FontAwesomeIcon icon={faUpload} /> Nahrať
          <input type="file" accept="audio/*" multiple hidden onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ''; }} />
        </label>
      </div>
      <SearchBox value={q} onChange={setQ} placeholder="Hľadať názov, interpreta, priečinok…" />
      <div className={`grid gap-2 mt-2 ${kinds.length > 1 ? 'grid-cols-2 xl:grid-cols-4' : 'grid-cols-3'}`}>
        {kinds.length > 1 && <Select small icon={faFilter} value={kf} onChange={setKf} options={[{ value: '' as const, label: 'Všetky druhy' }, ...kinds.map((k) => ({ value: k.value, label: k.plural, icon: k.icon }))]} />}
        <Select small icon={faGuitar} value={genre} onChange={setGenre} options={[{ value: '', label: 'Všetky žánre' }, ...genres.map((g) => ({ value: g, label: g }))]} />
        <Select small icon={faHashtag} value={tag} onChange={setTag} options={[{ value: '', label: 'Všetky tagy' }, ...tags.map((g) => ({ value: g, label: `#${g}` }))]} />
        <Select small icon={faUser} value={who} onChange={setWho} options={[{ value: '', label: 'Pridal ktokoľvek' }, ...people.map(([id, name]) => ({ value: id, label: name }))]} />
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
        {missing.length > 0 && <button className="btn-ghost text-red-300 hover:text-white flex-shrink-0" onClick={() => onPickMany(missing)}><FontAwesomeIcon icon={faPlus} /> Pridať zobrazené ({missing.length})</button>}
      </div>

      <div className="flex-1 min-h-0 overflow-auto space-y-1 pr-1">
        {subs.map((p) => {
          const inside = pool.filter((t) => inDir(t, p));
          const left = inside.filter((t) => !isOn(t));
          return (
            <div key={p} className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-gray-700/60 cursor-pointer" onClick={() => setDir(p)}>
              <span className="w-7 flex justify-center"><FontAwesomeIcon icon={faFolder} className="text-yellow-500/80" /></span>
              <span className="flex-1 min-w-0 truncate text-sm text-white">{p.split('/').pop()}</span>
              <span className="text-xs text-gray-400">{inside.length}</span>
              {onLink && (links!.some((x) => x !== p && under(p, x)) ? null : (
                <button className={`btn-ghost ${links!.includes(p) ? '!text-green-400' : ''}`} title={links!.includes(p) ? 'Odpojiť priečinok' : 'Prepojiť: čo do priečinka pribudne alebo z neho zmizne, zmení sa aj tu'}
                  onClick={(e) => { e.stopPropagation(); onLink(p); }}><FontAwesomeIcon icon={links!.includes(p) ? faLinkSlash : faLink} /> {links!.includes(p) ? 'odpojiť' : 'prepojiť'}</button>
              ))}
              {left.length > 0
                ? <button className="btn-ghost" title="Pridať celý priečinok" onClick={(e) => { e.stopPropagation(); onPickMany(left); }}><FontAwesomeIcon icon={faPlus} /> všetko</button>
                : <FontAwesomeIcon icon={faCheck} className="text-xs text-green-400 px-2" />}
            </div>
          );
        })}
        {shown.map((t) => {
          const on = isOn(t);
          const n = count?.(t) ?? 0;
          return (
            <div key={t.id} className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg cursor-pointer transition ${on ? 'bg-red-500/10' : 'hover:bg-gray-700/60'}`} onClick={() => onPick(t)}>
              <PlayButton track={t} />
              <KindIcon kind={t.kind} />
              <div className="min-w-0 flex-1">
                <TrackTitle track={t} />
                <div className="text-xs text-gray-400 truncate">{[t.artist, ...t.genres, ...t.tags.map((x) => `#${x}`), filtering && (t.folder || 'Knižnica')].filter(Boolean).join(' · ') || '—'}</div>
                <PreviewBar track={t} />
              </div>
              <span className="text-xs text-gray-400 tabular-nums">{dur(t.durationSec)}</span>
              {multi && n > 0 && <span className="text-[10px] font-semibold text-red-300 tabular-nums">{n}×</span>}
              <span className={`w-6 h-6 rounded-md flex items-center justify-center text-[10px] flex-shrink-0 ${on && !multi ? 'bg-red-600 text-white' : 'bg-gray-700 text-gray-300'}`}><FontAwesomeIcon icon={on && !multi ? faCheck : faPlus} /></span>
            </div>
          );
        })}
        {!subs.length && !shown.length && <div className="empty">{filtering ? 'Nič sa nenašlo.' : `V tomto priečinku nie sú žiadne ${what}. Pusti sem súbory a nahrajú sa.`}</div>}
      </div>
    </div>
  );
}

/**
 * A Zostava's slots. Left: the order (drag to rearrange), with "after the last slot: start over / stop".
 * Right: what to add, from the segments (N songs or a jingle from one) or the library (one fixed file).
 */
function SlotEditor({ slots, loop, segs, segName, tracks, editable, onChange, onLoop }: {
  slots: Slot[]; loop: boolean; segs: Segment[]; segName: Map<number, string>; tracks: Track[]; editable: boolean;
  onChange: (v: Slot[]) => void; onLoop: (v: boolean) => void;
}) {
  const up = useUploader();
  const [extra, setExtra] = useState<Track[]>([]);
  const [src, setSrc] = useState<'segments' | 'library'>('segments');
  const [dir, setDir] = useState('');
  const [kf, setKf] = useState<Track['kind'] | ''>('');
  const [q, setQ] = useState('');
  const [drag, setDrag] = useState<number | null>(null);
  const lib = useMemo(() => [...extra.filter((e) => !tracks.some((t) => t.id === e.id)), ...tracks], [tracks, extra]);
  const byId = useMemo(() => new Map(lib.map((t) => [t.id, t])), [lib]);
  const segById = useMemo(() => new Map(segs.map((s) => [s.id, s])), [segs]);
  const used = useMemo(() => {
    const m = new Map<number, number>();
    for (const x of slots) if (x.type === 'track' && x.trackId) m.set(x.trackId, (m.get(x.trackId) ?? 0) + 1);
    return m;
  }, [slots]);
  const len = zostavaLength(slots, new Map(lib.map((t) => [t.id, t.durationSec])));

  const addTracks = (list: Track[]) => onChange([...slots, ...list.map((t): Slot => ({ type: 'track', trackId: t.id, segmentId: null, pick: 'song', count: 1 }))]);
  const addSeg = (s: Segment, pick: Slot['pick']) => onChange([...slots, { type: 'segment', segmentId: s.id, pick, count: 1, trackId: null }]);
  const patch = (i: number, p: Partial<Slot>) => onChange(slots.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const removeAt = (i: number) => onChange(slots.filter((_, j) => j !== i));
  const move = (from: number, to: number) => {
    if (from === to) return;
    const next = [...slots];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    onChange(next);
  };
  const drop = async (files: File[]) => {
    if (!editable || !files.length) return;
    const done = await up.upload(files, kf || 'song', dir);
    setExtra((e) => [...done, ...e]);
    addTracks(done);
  };
  const f = q.trim().toLowerCase();
  const shownSegs = segs.filter((s) => !f || s.name.toLowerCase().includes(f)).sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));

  const order = (
    <div className={pane}>
      <div className="flex items-center gap-2 mb-2 whitespace-nowrap flex-wrap">
        <h3 className="text-sm font-semibold text-white">Poradie</h3>
        <span className="text-xs text-gray-400">{slots.length}{len.fixed > 0 && ` · ${dur(len.fixed)}${len.open ? ' + výber z blokov' : ''}`}</span>
      </div>
      <div className="flex items-center gap-2 mb-2 flex-wrap">
        <span className="text-xs text-gray-400">Po poslednom slote</span>
        <Segmented value={loop ? 'loop' : 'stop'} disabled={!editable} onChange={(v) => onLoop(v === 'loop')} options={[
          { value: 'loop', label: 'Začať odznova', icon: faRotate },
          { value: 'stop', label: 'Skončiť', icon: faFlagCheckered },
        ]} />
      </div>
      <p className="text-xs text-gray-500 mb-2">{loop
        ? 'Hrá dookola, kým trvá pravidlo. V ďalšom vysielaní pokračuje tam, kde skončila.'
        : 'Zahrá sa raz od začiatku do konca, potom hrá to, čo je v kalendári pod ňou (napr. Default).'}</p>
      <div className="flex-1 min-h-0 overflow-auto space-y-1 pr-1">
        {slots.map((x, i) => {
          const t = x.type === 'track' && x.trackId ? byId.get(x.trackId) : undefined;
          const s = x.type === 'segment' && x.segmentId ? segById.get(x.segmentId) : undefined;
          return (
            <div key={i} draggable={editable}
              onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = 'move'; }}
              onDragOver={(e) => { if (drag !== null) e.preventDefault(); }}
              onDrop={(e) => { if (drag === null) return; e.preventDefault(); move(drag, i); setDrag(null); }}
              onDragEnd={() => setDrag(null)}
              className={`flex items-center gap-2.5 px-2.5 py-2 bg-gray-700 rounded-lg ${drag === i ? 'opacity-40' : ''}`}>
              {editable && <FontAwesomeIcon icon={faGripVertical} className="text-[11px] text-gray-500 cursor-grab" />}
              <span className="w-5 text-right text-xs text-gray-500 tabular-nums">{i + 1}.</span>
              {x.type === 'segment' ? <>
                <span className="w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0" style={{ background: `${s?.color ?? '#4b5563'}33` }}>
                  <FontAwesomeIcon icon={x.pick === 'jingle' ? faBell : faShuffle} className="text-[10px]" style={{ color: s?.color ?? '#9ca3af' }} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-white truncate">{s?.name ?? segName.get(x.segmentId ?? -1) ?? 'zmazaný blok'}</div>
                  <div className="text-xs text-gray-400 truncate">{x.pick === 'jingle' ? 'náhodný jingle z bloku' : 'náhodne z bloku'}{s?.ownerName && !s.isDefault ? ` · ${s.ownerName}` : ''}</div>
                </div>
                <NumberField className="w-24" value={x.count} min={1} max={50} disabled={!editable} suffix="×" onChange={(v) => patch(i, { count: v })} />
              </> : t ? <>
                <PlayButton track={t} />
                <KindIcon kind={t.kind} />
                <div className="min-w-0 flex-1">
                  <TrackTitle track={t} />
                  <div className="text-xs text-gray-400 truncate">{t.artist ?? kindInfo(t.kind).label}</div>
                  <PreviewBar track={t} />
                </div>
                <span className="text-xs text-gray-400 tabular-nums">{dur(t.durationSec)}</span>
              </> : <div className="flex-1 text-sm text-gray-500">zmazaný súbor</div>}
              {editable && <button className="btn-ghost hover:text-red-400" title="Odobrať" onClick={() => removeAt(i)}><FontAwesomeIcon icon={faXmark} /></button>}
            </div>
          );
        })}
        {!slots.length && <div className="empty">{editable ? 'Prázdne. Pridaj blok alebo súbor vpravo, alebo sem pusti súbory.' : 'Prázdne.'}</div>}
      </div>
    </div>
  );
  if (!editable) return <div className="max-w-2xl">{order}</div>;

  return (
    <DropZone onFiles={drop} label={`Pusti súbory: nahrajú sa do „${dir || 'Knižnica'}“ a pridajú na koniec zostavy`}>
      <UploadProgress items={up.items} />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {order}
        <div className="flex flex-col gap-2 min-h-0">
          <Segmented value={src} onChange={setSrc} options={[
            { value: 'segments', label: 'Z bloku', icon: faLayerGroup },
            { value: 'library', label: 'Pevný súbor', icon: faMusic },
          ]} />
          {src === 'segments' ? (
            <div className={paneShort}>
              <p className="text-xs text-gray-500 mb-2">Slot zahrá náhodnú skladbu (alebo jingle) z bloku. O to, čo v ňom je, sa stará jeho vlastník.</p>
              <SearchBox value={q} onChange={setQ} placeholder="Hľadať blok…" />
              <div className="flex-1 min-h-0 overflow-auto space-y-1 pr-1 mt-2">
                {shownSegs.map((s) => (
                  <div key={s.id} className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-gray-700/60">
                    <span className="w-2.5 h-8 rounded-sm flex-shrink-0" style={{ background: s.color }} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm text-white truncate">{s.isDefault ? `Default · /${s.defaultOf}.mp3` : s.name}</div>
                      <div className="text-xs text-gray-400 truncate">{s.songIds.length} skladieb · {s.jingleIds.length} jinglov{s.ownerName && !s.isDefault ? ` · ${s.ownerName}` : ''}</div>
                    </div>
                    <button className="btn-ghost" disabled={!s.songIds.length} onClick={() => addSeg(s, 'song')}><FontAwesomeIcon icon={faPlus} /> skladba</button>
                    {s.jingleIds.length > 0 && <button className="btn-ghost" onClick={() => addSeg(s, 'jingle')}><FontAwesomeIcon icon={faPlus} /> jingle</button>}
                  </div>
                ))}
                {!shownSegs.length && <div className="empty">{q ? 'Nič sa nenašlo.' : 'Zatiaľ žiadne bloky.'}</div>}
              </div>
            </div>
          ) : (
            <LibraryPane lib={lib} dir={dir} setDir={setDir} kf={kf} setKf={setKf} busy={up.busy} what="súbory" multi short
              isOn={(t) => used.has(t.id)} count={(t) => used.get(t.id) ?? 0} onPick={(t) => addTracks([t])} onPickMany={addTracks} onFiles={drop} />
          )}
        </div>
      </div>
    </DropZone>
  );
}
