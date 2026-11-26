'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faPlus, faTrash, faPen, faXmark, faMagnifyingGlass, faCalendarDays } from '@fortawesome/free-solid-svg-icons';
import { api, DAYS, dur, hhmm, parseHhmm, ruleText, type Me, type Rule, type Segment, type Track } from './api';
import { FilterBar } from './dash';
import { streamCrumbs, useNav } from './nav';
import { DropTarget, DropZone, UploadProgress, usePreventWindowDrop, useUploader } from './upload';
import { PlayButton, PreviewBar } from './preview';

/** One mountpoint's segments: its Default, the ones scheduled on it, and the rest (to schedule here). */
export default function SegmentsView() {
  const nav = useNav();
  const me = nav.me;
  const stream = nav.route.stream!;
  const cur = nav.streams.find((x) => x.name === stream);
  const [segs, setSegs] = useState<Segment[]>([]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [sel, setSel] = useState<number | null>(null);
  const [err, setErr] = useState('');
  usePreventWindowDrop();

  const load = useCallback(async () => {
    try {
      const [s, t, r] = await Promise.all([api<Segment[]>('/api/segments'), api<Track[]>('/api/tracks'), api<Rule[]>('/api/rules')]);
      setSegs(s); setTracks(t); setRules(r);
      setSel((c) => c ?? cur?.defaultSegmentId ?? null);
    } catch (e) { setErr((e as Error).message); }
  }, [cur?.defaultSegmentId]);
  useEffect(() => { load(); }, [load]);

  const here = new Set(rules.filter((r) => r.stream === stream).map((r) => r.segmentId));
  const groups = useMemo(() => {
    const byName = (a: Segment, b: Segment) => a.name.localeCompare(b.name);
    return [
      { title: 'Default', hint: 'hrá vždy, keď nič iné', list: segs.filter((s) => s.id === cur?.defaultSegmentId) },
      { title: 'Naplánované tu', hint: 'majú pravidlo na tomto mountpointe', list: segs.filter((s) => !s.isDefault && here.has(s.id)).sort(byName) },
      { title: 'Ostatné', hint: 'zatiaľ tu nehrajú', list: segs.filter((s) => !s.isDefault && !here.has(s.id)).sort(byName) },
    ];
  }, [segs, cur?.defaultSegmentId, rules, stream]); // eslint-disable-line react-hooks/exhaustive-deps
  const seg = segs.find((s) => s.id === sel) ?? null;

  const create = async () => {
    const s = await api<Segment>('/api/segments', { method: 'POST', json: { name: 'Nový segment', color: randomColor() } });
    await load(); setSel(s.id);
  };

  return (
    <>
      <FilterBar crumbs={streamCrumbs(nav, 'segments')}>
        <button className="btn" onClick={() => nav.go({ view: 'calendar', stream })}><FontAwesomeIcon icon={faCalendarDays} /> Kalendár</button>
        <button className="btn-primary py-1.5 text-xs" onClick={create}><FontAwesomeIcon icon={faPlus} /> Nový segment</button>
      </FilterBar>
      {err && <div className="rounded-md bg-red-900/50 p-3 mb-4 text-sm text-red-200">{err}</div>}
      <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-4 items-start">
        <div className="card space-y-4">
          {groups.map((g) => (
            <div key={g.title}>
              <div className="flex items-baseline justify-between mb-1.5">
                <h2 className="text-xs font-semibold text-white uppercase tracking-wide">{g.title}</h2>
                <span className="text-[11px] text-gray-500">{g.hint}</span>
              </div>
              {g.list.length ? (
                <div className="space-y-1.5">
                  {g.list.map((s) => (
                    <button key={s.id} className={s.id === sel ? 'row-item-on' : 'row-item'} onClick={() => setSel(s.id)}>
                      <span className="w-2.5 h-2.5 rounded-sm flex-shrink-0" style={{ background: s.color }} />
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-medium text-white truncate">{s.name}</span>
                        <span className="block text-xs text-gray-400">
                          {s.songIds.length} skladieb{!s.isDefault && ` · ${rules.filter((r) => r.segmentId === s.id && r.stream === stream).length} pravidiel tu`}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              ) : <div className="text-xs text-gray-500 py-1">—</div>}
            </div>
          ))}
        </div>
        {seg
          ? <Editor key={seg.id} me={me} seg={seg} tracks={tracks} rules={rules.filter((r) => r.segmentId === seg.id)} reload={load} onDeleted={() => setSel(null)} />
          : <div className="card"><div className="empty">Vyber segment vľavo alebo vytvor nový.</div></div>}
      </div>
    </>
  );
}

function Editor({ me, seg, tracks, rules, reload, onDeleted }: {
  me: Me; seg: Segment; tracks: Track[]; rules: Rule[]; reload: () => Promise<void>; onDeleted: () => void;
}) {
  const nav = useNav();
  const curStream = nav.route.stream!;
  const editable = me.manageAll || seg.ownerId === me.id || (seg.isDefault && !!nav.streams.find((s) => s.defaultSegmentId === seg.id)?.canEditDefault);
  const canProgram = (name: string) => !!nav.streams.find((s) => s.name === name)?.canProgram;
  const [draft, setDraft] = useState(seg);
  const [msg, setMsg] = useState('');
  const dirty = JSON.stringify(draft) !== JSON.stringify(seg);
  const songs = tracks.filter((t) => t.kind === 'song');
  const jingles = tracks.filter((t) => t.kind === 'jingle');
  const set = <K extends keyof Segment>(k: K, v: Segment[K]) => { setMsg(''); setDraft({ ...draft, [k]: v }); };

  const save = async () => {
    try { await api(`/api/segments/${seg.id}`, { method: 'PUT', json: draft }); await reload(); setMsg('Uložené.'); }
    catch (e) { setMsg((e as Error).message); }
  };
  const remove = async () => {
    if (!confirm(`Zmazať segment „${seg.name}“ aj s pravidlami?`)) return;
    await api(`/api/segments/${seg.id}`, { method: 'DELETE' });
    await reload(); onDeleted();
  };
  /** Dropped files: upload, then add to this segment and save that list right away. */
  const addUploaded = async (key: 'songIds' | 'jingleIds', ids: number[]) => {
    if (!ids.length) return;
    const list = [...new Set([...draft[key], ...ids])];
    setDraft((d) => ({ ...d, [key]: list }));
    await api(`/api/segments/${seg.id}`, { method: 'PUT', json: { [key]: list } });
    await reload();
  };

  return (
    <div className="space-y-4">
      <div className="card">
        <div className="flex items-center gap-3 flex-wrap">
          <input type="color" value={draft.color} disabled={!editable} onChange={(e) => set('color', e.target.value)}
            className="w-9 h-9 rounded-md bg-transparent border border-gray-600 cursor-pointer p-0.5" />
          <input className="input text-base font-semibold flex-1 min-w-[200px]" value={draft.name} disabled={!editable || seg.isDefault}
            onChange={(e) => set('name', e.target.value)} />
          <span className="text-xs text-gray-400">{seg.isDefault ? `hrá 24/7 na /${seg.defaultOf ?? '?'}.mp3 pod všetkými pravidlami` : `vlastník: ${seg.ownerName ?? '—'}`}</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">
          <label className="label">Jingle po každých … skladbách
            <input className="input w-full" type="number" min={0} max={50} disabled={!editable}
              value={draft.jingleEvery} onChange={(e) => set('jingleEvery', Number(e.target.value))} />
          </label>
          <JingleSelect label="Úvodný jingle" value={draft.startJingleId} jingles={jingles} disabled={!editable} onChange={(v) => set('startJingleId', v)} />
          <JingleSelect label="Záverečný jingle" value={draft.endJingleId} jingles={jingles} disabled={!editable} onChange={(v) => set('endJingleId', v)} />
        </div>
        {editable && (
          <div className="flex items-center gap-2 mt-4">
            <button className="btn-primary py-1.5 text-xs" disabled={!dirty} onClick={save}>Uložiť</button>
            {dirty && <button className="btn-ghost" onClick={() => setDraft(seg)}>Zrušiť zmeny</button>}
            {msg && <span className="text-xs text-gray-400">{msg}</span>}
            <span className="flex-1" />
            {!seg.isDefault && <button className="btn-ghost hover:text-red-400" onClick={remove}><FontAwesomeIcon icon={faTrash} /> Zmazať segment</button>}
          </div>
        )}
      </div>

      <TrackList title="Skladby" kind="song" hint="Hrajú náhodne: najprv nehrané, potom náhodne z tých, čo hrali najdávnejšie."
        all={songs} chosen={draft.songIds} editable={editable}
        onChange={(ids) => set('songIds', ids)} onUploaded={(ids) => addUploaded('songIds', ids)} />

      <TrackList title="Jingle v segmente" kind="jingle" hint={`Jeden z nich zahrá po každých ${draft.jingleEvery || '—'} skladbách.`}
        all={jingles} chosen={draft.jingleIds} editable={editable}
        onChange={(ids) => set('jingleIds', ids)} onUploaded={(ids) => addUploaded('jingleIds', ids)} />

      {!seg.isDefault && <Rules seg={seg} rules={rules} editable={editable} canProgram={canProgram} reload={reload} streams={me.streams.map((s) => s.name)} stream={curStream} />}
    </div>
  );
}

function JingleSelect({ label, value, jingles, disabled, onChange }: { label: string; value: number | null; jingles: Track[]; disabled: boolean; onChange: (v: number | null) => void }) {
  return (
    <label className="label">{label}
      <select className="input w-full" value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
        <option value="">— žiadny —</option>
        {jingles.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
      </select>
    </label>
  );
}

/** Chosen tracks as rows (remove with ×), a search box to add from the library, and a drop zone for new files. */
function TrackList({ title, hint, kind, all, chosen, editable, onChange, onUploaded }: {
  title: string; hint: string; kind: Track['kind']; all: Track[]; chosen: number[]; editable: boolean;
  onChange: (ids: number[]) => void; onUploaded: (ids: number[]) => void;
}) {
  const [q, setQ] = useState('');
  const up = useUploader();
  const byId = new Map(all.map((t) => [t.id, t]));
  const picked = chosen.map((id) => byId.get(id)).filter((t): t is Track => !!t);
  const total = picked.reduce((a, t) => a + t.durationSec, 0);
  const f = q.toLowerCase();
  const matches = f ? all.filter((t) => !chosen.includes(t.id) && `${t.title} ${t.artist ?? ''} ${t.genre ?? ''} ${t.folder} ${t.tags.map((x) => `#${x}`).join(' ')}`.toLowerCase().includes(f)).slice(0, 10) : [];
  const folderList = [...new Set(all.map((t) => t.folder).filter(Boolean))].sort();
  const genreList = [...new Set(all.map((t) => t.genre).filter((g): g is string => !!g))].sort();
  const addMany = (pick: (t: Track) => boolean) => onChange([...chosen, ...all.filter((t) => pick(t) && !chosen.includes(t.id)).map((t) => t.id)]);
  const drop = async (files: File[]) => { if (editable && files.length) onUploaded((await up.upload(files, kind)).map((t) => t.id)); };
  const what = kind === 'song' ? 'skladby' : 'jingle';

  const body = (
    <div className="card">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="card-title">{title} <span className="text-gray-400 font-normal">· {picked.length}{kind === 'song' && ` · ${dur(total)}`}</span></h2>
        {up.busy && <span className="text-xs text-gray-400">Nahrávam…</span>}
      </div>
      <div className="card-hint">{hint}{editable && ` Nové ${what} môžeš pustiť priamo sem.`}</div>
      <UploadProgress items={up.items} />

      {editable && (
        <div className="relative mb-3">
          <FontAwesomeIcon icon={faMagnifyingGlass} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-xs" />
          <input className="input w-full pl-8" placeholder={`Pridať ${what}: názov, interpret, žáner, priečinok, #tag…`} value={q} onChange={(e) => setQ(e.target.value)} />
          {matches.length > 0 && (
            <div className="absolute z-20 left-0 right-0 mt-1 bg-gray-700 rounded-md shadow-xl p-1 max-h-72 overflow-auto">
              {matches.map((t) => (
                <button key={t.id} className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded text-left hover:bg-gray-600"
                  onClick={() => { onChange([...chosen, t.id]); setQ(''); }}>
                  <span className="min-w-0 truncate text-sm text-white">{t.title}{t.artist && <span className="text-gray-400"> · {t.artist}</span>}<span className="text-gray-500 text-xs"> {[t.genre, t.folder].filter(Boolean).join(' · ')}</span></span>
                  <span className="text-xs text-gray-400 flex-shrink-0">{dur(t.durationSec)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {editable && (folderList.length > 0 || genreList.length > 0) && (
        <div className="flex flex-wrap gap-2 mb-3">
          {folderList.length > 0 && (
            <select className="input py-1 text-xs" value="" onChange={(e) => { const v = e.target.value; if (v) addMany((t) => t.folder === v || t.folder.startsWith(`${v}/`)); }}>
              <option value="">+ celý priečinok…</option>
              {folderList.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          )}
          {genreList.length > 0 && (
            <select className="input py-1 text-xs" value="" onChange={(e) => { const v = e.target.value; if (v) addMany((t) => t.genre === v); }}>
              <option value="">+ celý žáner…</option>
              {genreList.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          )}
          {picked.length > 0 && <button className="btn-ghost ml-auto" onClick={() => confirm(`Odobrať všetkých ${picked.length} zo segmentu?`) && onChange([])}>Vyprázdniť</button>}
        </div>
      )}

      {picked.length ? (
        <div className="space-y-1 max-h-96 overflow-auto">
          {picked.map((t) => (
            <div key={t.id} className="flex items-center justify-between gap-3 px-2.5 py-2 bg-gray-700 rounded-lg">
              <PlayButton track={t} />
              <div className="min-w-0 flex-1">
                <div className="text-sm text-white truncate">{t.title}</div>
                {(t.artist || t.genre) && <div className="text-xs text-gray-400 truncate">{[t.artist, t.genre].filter(Boolean).join(' · ')}</div>}
                <PreviewBar track={t} />
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <span className="text-xs text-gray-400">{dur(t.durationSec)}</span>
                {editable && <button className="btn-ghost hover:text-red-400" title="Odobrať" onClick={() => onChange(chosen.filter((id) => id !== t.id))}><FontAwesomeIcon icon={faXmark} /></button>}
              </div>
            </div>
          ))}
        </div>
      ) : editable
        ? <DropTarget label={`Pusti sem ${what} alebo klikni`} hint="nahrajú sa do knižnice a pridajú do segmentu" onFiles={drop} />
        : <div className="empty">Prázdne.</div>}
    </div>
  );

  return editable ? <DropZone onFiles={drop} label={`Pusti ${what} do segmentu`}>{body}</DropZone> : body;
}

const emptyRule = { stream: '', name: '', days: [] as number[], date: '', start: '07:00', lengthMin: 60, repeat: 'weekly' as 'weekly' | 'once', priority: 1, until: '' };

function Rules({ seg, rules: all, editable: segEditable, canProgram, reload, streams: allStreams, stream }: {
  seg: Segment; rules: Rule[]; editable: boolean; canProgram: (s: string) => boolean; reload: () => Promise<void>; streams: string[]; stream: string;
}) {
  const streams = allStreams.filter(canProgram);
  const editable = segEditable && streams.length > 0;
  const rules = [...all].sort((a, b) => Number(b.stream === stream) - Number(a.stream === stream));
  const [f, setF] = useState({ ...emptyRule, stream });
  const [editId, setEditId] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const now = Date.now();

  const edit = (r: Rule) => {
    setEditId(r.id);
    setF({
      stream: r.stream, name: r.name, days: JSON.parse(r.days), date: r.date ?? '', start: hhmm(r.startMinute), lengthMin: r.lengthMin,
      repeat: r.repeat, priority: r.priority, until: r.repeat === 'weekly' && r.expiresAt ? new Date(r.expiresAt).toISOString().slice(0, 10) : '',
    });
  };
  const submit = async () => {
    setErr('');
    const body = {
      segmentId: seg.id, stream: f.stream || stream, name: f.name, days: f.days, date: f.date || null, startMinute: parseHhmm(f.start), lengthMin: f.lengthMin,
      repeat: f.repeat, priority: f.priority, until: f.until ? new Date(`${f.until}T23:59:59`).getTime() : null,
    };
    try {
      await api(editId ? `/api/rules/${editId}` : '/api/rules', { method: editId ? 'PUT' : 'POST', json: body });
      setF({ ...emptyRule, stream }); setEditId(null); await reload();
    } catch (e) { setErr((e as Error).message); }
  };
  const remove = async (r: Rule) => {
    if (!confirm(`Zmazať pravidlo „${r.name}“?`)) return;
    await api(`/api/rules/${r.id}`, { method: 'DELETE' }); await reload();
  };

  return (
    <div className="card">
      <h2 className="card-title">Pravidlá</h2>
      <div className="card-hint">Kedy segment hrá. Pri prekrytí hrá vyššia priorita (Default má 0). Pieseň, ktorá práve hrá, sa vždy dohrá.</div>
      {rules.length ? (
        <div className="space-y-1.5 mb-4">
          {rules.map((r) => {
            const expired = r.expiresAt != null && r.expiresAt < now;
            return (
              <div key={r.id} className={`flex items-center justify-between gap-3 p-2.5 bg-gray-700 rounded-lg ${expired ? 'opacity-50' : ''}`}>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-white">{r.name}<span className={r.stream === stream ? 'text-red-400 font-normal' : 'text-gray-400 font-normal'}> · /{r.stream}.mp3</span></div>
                  <div className="text-xs text-gray-400">
                    {ruleText(r)} · {r.repeat === 'once' ? (expired ? 'jednorazovo, skončilo' : 'jednorazovo') : `každý týždeň${r.expiresAt ? ` do ${new Date(r.expiresAt).toLocaleDateString('sk-SK')}` : ''}`}
                  </div>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <span className="text-sm font-bold text-orange-400 mr-2">P{r.priority}</span>
                  {editable && canProgram(r.stream) && <>
                    <button className="btn-ghost" title="Upraviť" onClick={() => edit(r)}><FontAwesomeIcon icon={faPen} /></button>
                    <button className="btn-ghost hover:text-red-400" title="Zmazať" onClick={() => remove(r)}><FontAwesomeIcon icon={faTrash} /></button>
                  </>}
                </div>
              </div>
            );
          })}
        </div>
      ) : <div className="empty mb-2">Zatiaľ žiadne pravidlo, segment nehrá.</div>}

      {editable && (
        <div className="border-t border-gray-700 pt-4 space-y-3">
          <div className="text-xs font-semibold text-white">{editId ? 'Upraviť pravidlo' : 'Nové pravidlo'}</div>
          <div className="flex flex-wrap gap-3 items-end">
            {streams.length > 1 && (
              <label className="label">Stream
                <select className="input" value={f.stream || stream} onChange={(e) => setF({ ...f, stream: e.target.value })}>
                  {streams.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
            )}
            <label className="label">Názov<input className="input w-36" placeholder="RÁNO" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <label className="label">Opakovanie
              <select className="input" value={f.repeat} onChange={(e) => setF({ ...f, repeat: e.target.value as 'weekly' | 'once' })}>
                <option value="weekly">každý týždeň</option><option value="once">jednorazovo</option>
              </select>
            </label>
            {f.repeat === 'weekly' ? (
              <div className="label">Dni
                <div className="flex gap-1">
                  {DAYS.map((d, i) => (
                    <button key={d} type="button" className={f.days.includes(i + 1) ? 'pill-on w-10 px-0' : 'pill w-10 px-0 bg-gray-700'}
                      onClick={() => setF({ ...f, days: f.days.includes(i + 1) ? f.days.filter((x) => x !== i + 1) : [...f.days, i + 1] })}>{d}</button>
                  ))}
                </div>
              </div>
            ) : (
              <label className="label">Dátum<input className="input" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
            )}
          </div>
          <div className="flex flex-wrap gap-3 items-end">
            <label className="label">Začiatok<input className="input" type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
            <label className="label">Dĺžka (min)<input className="input w-24" type="number" min={1} max={1440} value={f.lengthMin} onChange={(e) => setF({ ...f, lengthMin: Number(e.target.value) })} /></label>
            <label className="label">Priorita<input className="input w-20" type="number" min={1} max={1000} value={f.priority} onChange={(e) => setF({ ...f, priority: Number(e.target.value) })} /></label>
            {f.repeat === 'weekly' && <label className="label">Platí do (nepovinné)<input className="input" type="date" value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} /></label>}
            <button className="btn-primary py-1.5 text-xs" onClick={submit}>{editId ? 'Uložiť pravidlo' : 'Pridať pravidlo'}</button>
            {editId && <button className="btn-ghost" onClick={() => { setEditId(null); setF({ ...emptyRule, stream }); }}>Zrušiť</button>}
          </div>
          {err && <div className="rounded-md bg-red-900/50 p-3 text-sm text-red-200">{err}</div>}
        </div>
      )}
    </div>
  );
}

function randomColor() {
  const c = ['#96120f', '#2563eb', '#7c3aed', '#059669', '#d97706', '#db2777', '#0891b2', '#65a30d'];
  return c[Math.floor(Math.random() * c.length)];
}
