'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, DAYS, dur, hhmm, parseHhmm, ruleText, type Me, type Rule, type Segment, type Track } from './api';

/** Segment list on the left, editor (music, jingles, rules) on the right. */
export default function SegmentsView({ me }: { me: Me }) {
  const [segs, setSegs] = useState<Segment[]>([]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [sel, setSel] = useState<number | null>(null);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const [s, t, r] = await Promise.all([api<Segment[]>('/api/segments'), api<Track[]>('/api/tracks'), api<Rule[]>('/api/rules')]);
      setSegs(s); setTracks(t); setRules(r);
    } catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const sorted = useMemo(() => [...segs].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name)), [segs]);
  const seg = segs.find((s) => s.id === sel) ?? null;

  const create = async () => {
    const s = await api<Segment>('/api/segments', { method: 'POST', json: { name: 'Nový segment', color: randomColor() } });
    await load(); setSel(s.id);
  };

  return (
    <>
      <h1>Segmenty</h1>
      <p className="sub">Segment = výber skladieb a jinglov. Pravidlá určujú, kedy hrá. Default hrá vždy, keď nehrá nič iné.</p>
      {err && <p className="err">{err}</p>}
      <div className="split">
        <div className="card">
          <div className="row between" style={{ marginBottom: 8 }}>
            <h2 style={{ margin: 0 }}>Všetky</h2>
            <button className="btn primary" onClick={create}>+ Nový</button>
          </div>
          <div className="list">
            {sorted.map((s) => (
              <button key={s.id} className={`item ${s.id === sel ? 'active' : ''}`} onClick={() => setSel(s.id)}>
                <span className="swatch" style={{ background: s.color }} />
                <span style={{ flex: 1 }}>{s.name}</span>
                <span className="muted small">{s.isDefault ? '24/7' : `${rules.filter((r) => r.segmentId === s.id).length} prav.`}</span>
              </button>
            ))}
          </div>
        </div>
        {seg
          ? <Editor key={seg.id} me={me} seg={seg} tracks={tracks} rules={rules.filter((r) => r.segmentId === seg.id)} reload={load} onDeleted={() => setSel(null)} />
          : <div className="card muted">Vyber segment vľavo alebo vytvor nový.</div>}
      </div>
    </>
  );
}

function Editor({ me, seg, tracks, rules, reload, onDeleted }: {
  me: Me; seg: Segment; tracks: Track[]; rules: Rule[]; reload: () => Promise<void>; onDeleted: () => void;
}) {
  const editable = me.manageAll || seg.ownerId === me.id;
  const [draft, setDraft] = useState(seg);
  const [filter, setFilter] = useState('');
  const [msg, setMsg] = useState('');
  const dirty = JSON.stringify(draft) !== JSON.stringify(seg);
  const songs = tracks.filter((t) => t.kind === 'song');
  const jingles = tracks.filter((t) => t.kind === 'jingle');
  const set = <K extends keyof Segment>(k: K, v: Segment[K]) => setDraft({ ...draft, [k]: v });
  const toggle = (k: 'songIds' | 'jingleIds', id: number) =>
    set(k, draft[k].includes(id) ? draft[k].filter((x) => x !== id) : [...draft[k], id]);
  const totalSec = songs.filter((t) => draft.songIds.includes(t.id)).reduce((a, t) => a + t.durationSec, 0);

  const save = async () => {
    try {
      await api(`/api/segments/${seg.id}`, { method: 'PUT', json: draft });
      await reload(); setMsg('Uložené.');
    } catch (e) { setMsg((e as Error).message); }
  };
  const remove = async () => {
    if (!confirm(`Zmazať segment „${seg.name}“ aj s pravidlami?`)) return;
    await api(`/api/segments/${seg.id}`, { method: 'DELETE' });
    await reload(); onDeleted();
  };

  return (
    <div className="stack">
      <div className="card stack">
        <div className="row between">
          <div className="row">
            <input type="color" value={draft.color} disabled={!editable} onChange={(e) => set('color', e.target.value)}
              style={{ width: 32, height: 32, border: 0, background: 'none', padding: 0 }} />
            <input className="input" style={{ fontSize: 16, fontWeight: 600, width: 260 }} value={draft.name} disabled={!editable || seg.isDefault}
              onChange={(e) => set('name', e.target.value)} />
          </div>
          <span className="muted small">{seg.isDefault ? 'hrá 24/7 pod všetkým' : `vlastník: ${seg.ownerName ?? '—'}`}</span>
        </div>
        <div className="row" style={{ gap: 16 }}>
          <label className="field">Jingle po každých
            <div className="row"><input className="input" type="number" min={0} max={50} style={{ width: 70 }} disabled={!editable}
              value={draft.jingleEvery} onChange={(e) => set('jingleEvery', Number(e.target.value))} /> <span>skladbách</span></div>
          </label>
          <JingleSelect label="Úvodný jingle" value={draft.startJingleId} jingles={jingles} disabled={!editable} onChange={(v) => set('startJingleId', v)} />
          <JingleSelect label="Záverečný jingle" value={draft.endJingleId} jingles={jingles} disabled={!editable} onChange={(v) => set('endJingleId', v)} />
        </div>
      </div>

      <div className="card">
        <div className="row between" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Skladby <span className="muted small">{draft.songIds.length} · {dur(totalSec)}</span></h2>
          <input className="input" placeholder="Hľadať…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <TrackPicker list={songs} chosen={draft.songIds} filter={filter} disabled={!editable} onToggle={(id) => toggle('songIds', id)} />
        <p className="muted small" style={{ marginBottom: 0 }}>Hrajú náhodne: najprv nehrané, potom náhodne z tých, čo hrali najdávnejšie.</p>
      </div>

      <div className="card">
        <h2>Jingle v segmente <span className="muted small">{draft.jingleIds.length}</span></h2>
        <TrackPicker list={jingles} chosen={draft.jingleIds} filter={filter} disabled={!editable} onToggle={(id) => toggle('jingleIds', id)} />
      </div>

      {editable && (
        <div className="row">
          <button className="btn primary" disabled={!dirty} onClick={save}>Uložiť</button>
          {dirty && <button className="btn ghost" onClick={() => setDraft(seg)}>Zrušiť zmeny</button>}
          {msg && <span className="muted small">{msg}</span>}
          <span style={{ flex: 1 }} />
          {!seg.isDefault && <button className="btn danger" onClick={remove}>Zmazať segment</button>}
        </div>
      )}

      {!seg.isDefault && <Rules seg={seg} rules={rules} editable={editable} reload={reload} streams={me.streams} />}
    </div>
  );
}

function JingleSelect({ label, value, jingles, disabled, onChange }: { label: string; value: number | null; jingles: Track[]; disabled: boolean; onChange: (v: number | null) => void }) {
  return (
    <label className="field">{label}
      <select className="input" value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
        <option value="">— žiadny —</option>
        {jingles.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}
      </select>
    </label>
  );
}

function TrackPicker({ list, chosen, filter, disabled, onToggle }: { list: Track[]; chosen: number[]; filter: string; disabled: boolean; onToggle: (id: number) => void }) {
  const f = filter.toLowerCase();
  const shown = list.filter((t) => !f || `${t.title} ${t.artist ?? ''}`.toLowerCase().includes(f))
    .sort((a, b) => Number(chosen.includes(b.id)) - Number(chosen.includes(a.id)));
  if (!list.length) return <p className="muted small">Knižnica je prázdna. Nahraj súbory v Knižnici.</p>;
  return (
    <div className="picker">
      {shown.map((t) => (
        <label key={t.id}>
          <input type="checkbox" checked={chosen.includes(t.id)} disabled={disabled} onChange={() => onToggle(t.id)} />
          <span style={{ flex: 1 }}>{t.title}{t.artist && <span className="muted"> · {t.artist}</span>}</span>
          <span className="muted small">{dur(t.durationSec)}</span>
        </label>
      ))}
    </div>
  );
}

const emptyRule = { stream: '', name: '', days: [] as number[], date: '', start: '07:00', lengthMin: 60, repeat: 'weekly' as 'weekly' | 'once', priority: 1, until: '' };

function Rules({ seg, rules, editable, reload, streams }: { seg: Segment; rules: Rule[]; editable: boolean; reload: () => Promise<void>; streams: string[] }) {
  const [f, setF] = useState(emptyRule);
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
      segmentId: seg.id, stream: f.stream || streams[0], name: f.name, days: f.days, date: f.date || null, startMinute: parseHhmm(f.start), lengthMin: f.lengthMin,
      repeat: f.repeat, priority: f.priority, until: f.until ? new Date(`${f.until}T23:59:59`).getTime() : null,
    };
    try {
      await api(editId ? `/api/rules/${editId}` : '/api/rules', { method: editId ? 'PUT' : 'POST', json: body });
      setF(emptyRule); setEditId(null); await reload();
    } catch (e) { setErr((e as Error).message); }
  };
  const remove = async (r: Rule) => {
    if (!confirm(`Zmazať pravidlo „${r.name}“?`)) return;
    await api(`/api/rules/${r.id}`, { method: 'DELETE' }); await reload();
  };

  return (
    <div className="card">
      <h2>Pravidlá — kedy hrá</h2>
      <table>
        <thead><tr><th>Názov</th><th>Kedy</th><th>Opakovanie</th><th>Priorita</th><th /></tr></thead>
        <tbody>
          {rules.map((r) => {
            const expired = r.expiresAt != null && r.expiresAt < now;
            return (
              <tr key={r.id} style={expired ? { opacity: .45 } : undefined}>
                <td>{r.name}{streams.length > 1 && <span className="muted small"> · {r.stream}</span>}</td>
                <td>{ruleText(r)}</td>
                <td>{r.repeat === 'once' ? (expired ? 'jednorazovo · skončilo' : 'jednorazovo') : `týždenne${r.expiresAt ? ` do ${new Date(r.expiresAt).toLocaleDateString('sk-SK')}` : ''}`}</td>
                <td><span className="chip">P{r.priority}</span></td>
                <td style={{ textAlign: 'right' }}>{editable && <>
                  <button className="btn ghost" onClick={() => edit(r)}>Upraviť</button>
                  <button className="btn ghost" onClick={() => remove(r)}>✕</button>
                </>}</td>
              </tr>
            );
          })}
          {!rules.length && <tr><td colSpan={5} className="muted">Zatiaľ žiadne pravidlo — segment nehrá.</td></tr>}
        </tbody>
      </table>

      {editable && (
        <div className="stack" style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--g700)' }}>
          <div className="row" style={{ gap: 12, alignItems: 'flex-end' }}>
            {streams.length > 1 && <label className="field">Stream
              <select className="input" value={f.stream || streams[0]} onChange={(e) => setF({ ...f, stream: e.target.value })}>
                {streams.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>}
            <label className="field">Názov<input className="input" placeholder="RÁNO" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} style={{ width: 140 }} /></label>
            <label className="field">Opakovanie
              <select className="input" value={f.repeat} onChange={(e) => setF({ ...f, repeat: e.target.value as 'weekly' | 'once' })}>
                <option value="weekly">každý týždeň</option><option value="once">jednorazovo</option>
              </select>
            </label>
            {f.repeat === 'weekly'
              ? <label className="field">Dni<div className="days">{DAYS.map((d, i) => (
                  <button key={d} type="button" className={f.days.includes(i + 1) ? 'on' : ''}
                    onClick={() => setF({ ...f, days: f.days.includes(i + 1) ? f.days.filter((x) => x !== i + 1) : [...f.days, i + 1] })}>{d}</button>
                ))}</div></label>
              : <label className="field">Dátum<input className="input" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>}
          </div>
          <div className="row" style={{ gap: 12, alignItems: 'flex-end' }}>
            <label className="field">Začiatok<input className="input" type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
            <label className="field">Dĺžka (min)<input className="input" type="number" min={1} max={1440} style={{ width: 90 }} value={f.lengthMin} onChange={(e) => setF({ ...f, lengthMin: Number(e.target.value) })} /></label>
            <label className="field">Priorita<input className="input" type="number" min={1} max={1000} style={{ width: 80 }} value={f.priority} onChange={(e) => setF({ ...f, priority: Number(e.target.value) })} /></label>
            {f.repeat === 'weekly' && <label className="field">Platí do (nepovinné)<input className="input" type="date" value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} /></label>}
            <button className="btn primary" onClick={submit}>{editId ? 'Uložiť pravidlo' : '+ Pridať pravidlo'}</button>
            {editId && <button className="btn ghost" onClick={() => { setEditId(null); setF(emptyRule); }}>Zrušiť</button>}
          </div>
          {err && <div className="err">{err}</div>}
          <p className="muted small" style={{ margin: 0 }}>Keď sa pravidlá prekrývajú, hrá vyššia priorita. Default má prioritu 0. Pieseň, ktorá práve hrá, sa vždy dohrá.</p>
        </div>
      )}
    </div>
  );
}

function randomColor() {
  const c = ['#96120f', '#2563eb', '#7c3aed', '#059669', '#d97706', '#db2777', '#0891b2', '#65a30d'];
  return c[Math.floor(Math.random() * c.length)];
}
