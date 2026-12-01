// TLIS Strih: the shell. Checks the curator's login, then shows one of three screens:
//   the list of projects  ·  "new clip" (episode, part of it, template)  ·  the editor of one project
// The address says which: /editor?project=7, or /editor?episode=396&from=61000&to=95000 (sent from Prepisovňa).
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Thumbnail } from '@remotion/player';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faMagnifyingGlass, faPlus, faScissors, faTrash } from '@fortawesome/free-solid-svg-icons';
import { FPS, HEIGHT, MAX_MS, PRESETS, WIDTH, captionsFromSentences, durationFrames, presetOf, sampleDoc, withPreset, type ClipDoc } from '../doc';
import { Clip } from '../remotion/Clip';
import { api, clock, embedded, loadTranscript, onLoginChange, tokens, type ArchiveRow, type Me, type Project, type ProjectRow, type TranscriptData } from './api';
import { Editor } from './Editor';
import { DialogHost, confirmBox } from './ui';

type Screen = { at: 'home' } | { at: 'new'; episode?: string; from?: number; to?: number } | { at: 'project'; id: number };

function screenFromUrl(): Screen {
  const q = new URLSearchParams(window.location.search);
  if (q.get('project')) return { at: 'project', id: Number(q.get('project')) };
  if (q.get('episode')) return { at: 'new', episode: q.get('episode')!, from: q.get('from') ? Number(q.get('from')) : undefined, to: q.get('to') ? Number(q.get('to')) : undefined };
  return { at: 'home' };
}

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [screen, setScreen] = useState<Screen>(screenFromUrl);

  const check = useCallback(() => {
    if (!tokens.get()) return setMe(null);
    api<Me>('/api/me').then(setMe, () => setMe(null));
  }, []);
  useEffect(check, [check]);
  // the curator logged out (or in) somewhere: follow it at once
  useEffect(() => onLoginChange(() => { if (!tokens.get()) setMe(null); else if (!me) check(); }), [me, check]);

  const go = useCallback((s: Screen) => {
    setScreen(s);
    const q = new URLSearchParams();
    if (embedded) q.set('embed', '1');
    if (s.at === 'project') q.set('project', String(s.id));
    window.history.replaceState(null, '', `/editor${q.size ? `?${q}` : ''}`);
    if (embedded) window.parent.postMessage({ type: 'tlis-editor-route', project: s.at === 'project' ? s.id : null }, window.location.origin);
  }, []);

  if (me === undefined) return <div className="center dim">Načítavam…</div>;
  if (!me) {
    // on its own the editor has no login screen: the curator has one, and brings you back here
    if (!embedded) { window.location.replace(`/#/editor${window.location.search}`); return null; }
    return <div className="center"><div className="notice"><b>Odhlásený</b><span>Prihlás sa v Kurátorovi, Strih sa odomkne sám.</span></div></div>;
  }
  if (!me.allowed) return <div className="center"><div className="notice"><b>Bez prístupu</b><span>{me.name}, tvoja rola zatiaľ nemá prístup do Kurátora.</span></div></div>;

  return (
    <>
      <DialogHost />
      {screen.at === 'project' ? <Editor key={screen.id} id={screen.id} me={me} onBack={() => go({ at: 'home' })} />
        : screen.at === 'new' ? <NewClip init={screen} onCancel={() => go({ at: 'home' })} onCreated={(id) => go({ at: 'project', id })} />
          : <Home me={me} onOpen={(id) => go({ at: 'project', id })} onNew={() => go({ at: 'new' })} />}
    </>
  );
}

// ---------------------------------------------------------------- projects

function Home({ me, onOpen, onNew }: { me: Me; onOpen: (id: number) => void; onNew: () => void }) {
  const [rows, setRows] = useState<ProjectRow[] | null>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => api<ProjectRow[]>('/api/clips').then(setRows, (e: Error) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const remove = async (p: ProjectRow) => {
    if (!await confirmBox({ title: `Zmazať projekt „${p.name}“?`, text: 'Nedá sa to vrátiť.', ok: 'Zmazať', danger: true })) return;
    try { await api(`/api/clips/${p.id}`, { method: 'DELETE' }); load(); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="page">
      <div className="bar">
        <div className="bar-title"><FontAwesomeIcon icon={faScissors} /> Strih</div>
        <button className="btn-primary" onClick={onNew}><FontAwesomeIcon icon={faPlus} />Nový klip</button>
      </div>
      {err && <div className="error">{err}</div>}
      {rows && !rows.length && (
        <div className="empty">
          <b>Zatiaľ žiadny klip</b>
          <span>Vyber úsek epizódy (najviac 2 minúty), šablónu, a titulky sa vyrobia z prepisu. Dá sa aj z Prepisovne: označ vety a stlač „Do strihu“.</span>
          <button className="btn-primary" onClick={onNew}><FontAwesomeIcon icon={faPlus} />Nový klip</button>
        </div>
      )}
      <div className="projects">
        {rows?.map((p) => (
          <div key={p.id} className="project" onClick={() => onOpen(p.id)}>
            <div className="project-thumb" data-template={p.template}>{presetOf(p.template).name}</div>
            <div className="project-body">
              <div className="project-name">{p.name}</div>
              <div className="dim small">{p.episodeTitle ?? '—'}</div>
              <div className="dim small">{clock(p.durationMs)} · {p.captions} titulkov · {p.updatedByName ?? p.ownerName ?? ''} · {new Date(p.updatedAt).toLocaleString('sk-SK', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
            </div>
            {(me.manageAll || p.ownerId === me.id) && <button className="btn-ghost danger" title="Zmazať" onClick={(e) => { e.stopPropagation(); remove(p); }}><FontAwesomeIcon icon={faTrash} /></button>}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- new clip

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** The templates as cards. With `doc` each card shows that project wearing the template; without, a sample. */
export function TemplateCards({ value, onChange, doc, frame }: { value: string; onChange: (t: string) => void; doc?: ClipDoc; frame?: number }) {
  return (
    <div className="templates">
      {PRESETS.map((t) => {
        const d = doc ? withPreset(doc, t.id) : sampleDoc(t.id);
        return (
          <button key={t.id} type="button" className={value === t.id ? 'template on' : 'template'} onClick={() => onChange(t.id)}>
            <div className="template-thumb">
              <Thumbnail component={Clip} inputProps={{ doc: d, audioUrl: null }} compositionWidth={WIDTH} compositionHeight={HEIGHT} fps={FPS}
                durationInFrames={Math.max(2, durationFrames(d))} frameToDisplay={Math.min(frame ?? 70, durationFrames(d) - 1)} style={{ width: '100%' }} />
            </div>
            <div className="template-name">{t.name}</div>
            <div className="template-hint">{t.hint}</div>
          </button>
        );
      })}
    </div>
  );
}

function NewClip({ init, onCancel, onCreated }: { init: { episode?: string; from?: number; to?: number }; onCancel: () => void; onCreated: (id: number) => void }) {
  const [episodes, setEpisodes] = useState<ArchiveRow[] | null>(null);
  const [q, setQ] = useState('');
  const [episodeId, setEpisodeId] = useState(init.episode ?? '');
  const [data, setData] = useState<TranscriptData | null>(null);
  const [range, setRange] = useState<{ from: number; to: number } | null>(init.from != null && init.to != null && init.to > init.from ? { from: init.from, to: init.to } : null);
  const [template, setTemplate] = useState('eter');
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (episodeId) return;
    api<{ episodes?: ArchiveRow[] }>('/api/transcribe').then((o) => setEpisodes((o.episodes ?? []).filter((e) => e.transcript?.status === 'done')), (e: Error) => setErr(e.message));
  }, [episodeId]);
  useEffect(() => {
    if (!episodeId) return;
    setData(null);
    loadTranscript(episodeId).then((d) => { setData(d); setName((n) => n || d.episode.title); }, (e: Error) => setErr(e.message));
  }, [episodeId]);

  const found = useMemo(() => {
    const words = norm(q).split(/\s+/).filter(Boolean);
    return (episodes ?? []).filter((e) => words.every((w) => norm(`${e.title} ${e.show ?? ''}`).includes(w))).slice(0, 60);
  }, [episodes, q]);

  const len = range ? range.to - range.from : 0;
  const tooLong = len > MAX_MS;
  // first click = where it starts, second = where it ends, a third starts over
  const [ended, setEnded] = useState(!!range);
  const pick = (s: { startMs: number; endMs: number }) => {
    if (!range || ended || s.startMs < range.from) { setRange({ from: s.startMs, to: s.endMs }); setEnded(false); }
    else { setRange({ from: range.from, to: s.endMs }); setEnded(true); }
  };
  // arriving from Prepisovňa with a part already chosen: show it
  useEffect(() => { if (data) document.querySelector('.sentence.on')?.scrollIntoView({ block: 'center' }); }, [data]);

  const create = async () => {
    if (!data || !range) return;
    setBusy(true); setErr('');
    try {
      const source = { from: Math.max(0, Math.round(range.from)), to: Math.round(range.to) };
      const doc: ClipDoc = {
        v: 2, template, layers: presetOf(template).layers(source.to - source.from), description: [data.episode.show, data.episode.title].filter(Boolean).join(' · '),
        episode: { id: data.episode.id, title: data.episode.title, show: data.episode.show },
        source,
        speakers: { ...data.speakerNames },
        captions: captionsFromSentences(data.sentences, range.from, range.to),
      };
      const p = await api<Project>('/api/clips', { method: 'POST', json: { name: name.trim() || data.episode.title, doc } });
      onCreated(p.id);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  return (
    <div className="page">
      <div className="bar">
        <div className="bar-title"><button className="btn-ghost" onClick={onCancel}><FontAwesomeIcon icon={faArrowLeft} /></button> Nový klip</div>
        <div className="row">
          {range && <span className={tooLong ? 'bad' : 'dim'}>{clock(range.from)} – {clock(range.to)} · {Math.round(len / 1000)} s{tooLong ? ' (najviac 120 s)' : ''}</span>}
          <button className="btn-primary" disabled={!data || !range || tooLong || len < 1000 || busy} onClick={create}>{busy ? 'Vytváram…' : 'Vytvoriť klip'}</button>
        </div>
      </div>
      {err && <div className="error">{err}</div>}
      <div className="new">
        <div className="new-col">
          <div className="section-title">1 · Epizóda a úsek</div>
          {!episodeId && (
            <>
              <label className="search"><FontAwesomeIcon icon={faMagnifyingGlass} /><input autoFocus placeholder="Hľadať epizódu s hotovým prepisom…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
              <div className="list">
                {!episodes && <div className="dim pad">Načítavam archív…</div>}
                {episodes && !found.length && <div className="dim pad">Nič sa nenašlo. Klip sa dá urobiť len z epizódy, ktorá už má prepis.</div>}
                {found.map((e) => (
                  <button key={e.id} className="list-row" onClick={() => setEpisodeId(e.id)}>
                    <span className="grow"><b>{e.title}</b><span className="dim small"> {e.show ?? ''}</span></span>
                    <span className="dim small">{e.date ? new Date(e.date).toLocaleDateString('sk-SK') : ''} · {clock(e.durationSec * 1000)}</span>
                  </button>
                ))}
              </div>
            </>
          )}
          {episodeId && (
            <>
              <div className="row between">
                <div><b>{data?.episode.title ?? `Epizóda ${episodeId}`}</b> <span className="dim small">{data?.episode.show ?? ''}</span></div>
                <button className="btn" onClick={() => { setEpisodeId(''); setData(null); setRange(null); }}>Iná epizóda</button>
              </div>
              <div className="dim small">Klikni na vetu, kde má klip začať, potom na vetu, kde má skončiť.</div>
              <div className="list sentences">
                {!data && <div className="dim pad">Načítavam prepis…</div>}
                {data && !data.sentences.length && <div className="dim pad">Táto epizóda ešte nemá prepis.</div>}
                {data?.sentences.map((s) => {
                  const on = !!range && s.endMs > range.from && s.startMs < range.to;
                  return (
                    <button key={s.idx} className={`sentence${on ? ' on' : ''}`} onClick={() => pick(s)}>
                      <span className="time">{clock(s.startMs)}</span>
                      <span>{s.speaker && <b className="dim">{data.speakerNames[s.speaker] ?? s.speaker}: </b>}{s.text}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
        <div className="new-col narrow">
          <div className="section-title">2 · Šablóna alebo prázdny projekt</div>
          <TemplateCards value={template} onChange={setTemplate} />
          <div className="section-title">3 · Názov projektu</div>
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Názov klipu" />
        </div>
      </div>
    </div>
  );
}
