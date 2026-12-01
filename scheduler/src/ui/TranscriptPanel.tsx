'use client';
// One episode's transcript: player, the text sentence by sentence (the word being spoken lights up), highlights and
// exports. The same panel is shown three ways: as a drawer from the Prepisovňa list, as a drawer from the episode's
// detail (Relácie › show › episode), and as its own page (#/transcripts/<episode>?t=<ms>).
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowUpRightFromSquare, faChartLine, faCheck, faDownload, faMinus, faPause, faPen, faPlay, faPlus, faScissors, faStar, faTrash } from '@fortawesome/free-solid-svg-icons';
import { api } from './api';
import { Drawer, SearchBox, Segmented, Select } from './controls';
import { confirmDialog, promptDialog, toast } from './dialogs';
import { Card, Empty, ErrorBox, Loading, Meter, PageBar, Tile, cx } from './kit';
import { HighlightItem } from './HighlightItem';
import { useNav } from './nav';
import { asset } from './cms/client';
import {
  EXPORTS, KINDS, clockMs, dayOf, downloadTranscript, hms, pct, speakerTone, speedOf, speedText,
  type HighlightKind, type Sentence, type TranscriptData,
} from './transcripts';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** One sentence. `pos` is only passed to the sentence being played, so the rest never re-render while audio runs. */
const Line = memo(function Line({ s, dom, active, pos, selected, marked, who, fixing, onSeek, onPick, onName, onFixing, onFix }: {
  s: Sentence; dom: string; active: boolean; pos: number; selected: boolean; marked: boolean;
  /** the speaker's name, only on the first sentence of each turn (empty = same speaker as the line above) */
  who: string;
  /** this line's words are open for a spelling fix: a click on a word corrects that one word (its time stays) */
  fixing: boolean;
  onSeek: (ms: number) => void; onPick: (idx: number, extend: boolean) => void; onName: (speaker: string) => void;
  onFixing: (idx: number) => void; onFix: (idx: number, word: number, current: string) => void;
}) {
  return (
    <div id={dom} className={cx('group flex items-start gap-2 px-2 py-1 rounded-md border-l-2', marked ? 'border-yellow-500' : 'border-transparent', who && 'mt-2',
      selected ? 'bg-red-900/30' : fixing ? 'bg-blue-900/20 ring-1 ring-inset ring-blue-500/40' : active ? 'bg-gray-700/70' : 'hover:bg-gray-700/30')}>
      <button type="button" onClick={() => onSeek(s.startMs)} title={s.editedAt ? `Prehrať od tejto vety · upravil ${s.editedBy ?? '?'} ${new Date(s.editedAt).toLocaleString('sk-SK')}` : 'Prehrať od tejto vety'}
        className="w-14 flex-shrink-0 pt-0.5 text-left text-[11px] tabular-nums text-gray-500 hover:text-red-400">
        {clockMs(s.startMs)}{s.editedAt ? <FontAwesomeIcon icon={faPen} className="ml-1 text-[8px] text-blue-400" /> : null}
      </button>
      <div className={cx('flex-1 min-w-0 text-sm leading-relaxed', active && !fixing ? 'text-gray-400' : 'text-gray-200')}>
        {who && s.speaker && (
          <button type="button" onClick={() => onName(s.speaker!)} title="Pomenovať rečníka"
            className={cx('block text-[11px] font-semibold leading-4 hover:underline', speakerTone(s.speaker))}>{who}</button>
        )}
        {fixing && s.words.length ? s.words.map((w, i) => (
          <span key={i} onClick={() => onFix(s.idx, i, w[0])} title="Opraviť toto slovo"
            className="cursor-text rounded px-0.5 -mx-0.5 underline decoration-dotted decoration-blue-400/70 underline-offset-4 hover:bg-blue-600 hover:text-white">{w[0]}{' '}</span>
        )) : active && s.words.length ? s.words.map((w, i) => (
          <span key={i} onClick={() => onSeek(w[1])}
            className={cx('cursor-pointer rounded px-0.5 -mx-0.5', pos >= w[1] && pos < w[2] ? 'bg-red-600 text-white' : pos >= w[2] ? 'text-white' : '')}>{w[0]}{' '}</span>
        )) : s.text}
      </div>
      {s.words.length > 0 && (
        <button type="button" onClick={() => onFixing(s.idx)} title={fixing ? 'Hotovo' : 'Opraviť preklep: klikni sem a potom na slovo. Čas slova ostáva.'}
          className={cx('flex-shrink-0 w-6 h-6 rounded text-[11px] transition', fixing ? 'text-blue-400' : 'text-gray-600 opacity-0 group-hover:opacity-100 hover:text-blue-400')}>
          <FontAwesomeIcon icon={faPen} />
        </button>
      )}
      <button type="button" onClick={(e) => onPick(s.idx, e.shiftKey)} title="Označiť ako highlight (Shift = až po túto vetu)"
        className={cx('flex-shrink-0 w-6 h-6 rounded text-[11px] transition', selected ? 'text-red-400' : 'text-gray-600 opacity-0 group-hover:opacity-100 hover:text-yellow-400')}>
        <FontAwesomeIcon icon={faStar} />
      </button>
    </div>
  );
});

export function TranscriptPanel({ episodeId, atMs, inDrawer, onLoaded, onLeave }: {
  episodeId: string; atMs?: number; inDrawer?: boolean; onLoaded?: (d: TranscriptData) => void; onLeave?: () => void;
}) {
  const nav = useNav();
  const [data, setData] = useState<TranscriptData | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const audio = useRef<HTMLAudioElement>(null);
  const [pos, setPos] = useState(atMs ?? 0);
  const [len, setLen] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [sel, setSel] = useState<{ from: number; to: number } | null>(null);
  const [kind, setKind] = useState<HighlightKind>('quote');
  const [note, setNote] = useState('');
  const dom = `tr-${episodeId}`;
  const loaded = useRef(onLoaded);
  loaded.current = onLoaded;
  const jumped = useRef(false);

  const load = useCallback(() => api<TranscriptData>(`/api/transcribe/${encodeURIComponent(episodeId)}`)
    .then((d) => { setData(d); setErr(''); loaded.current?.(d); }).catch((e) => setErr((e as Error).message)), [episodeId]);
  useEffect(() => { load(); }, [load]);
  // while it is being transcribed the text keeps growing
  const running = data?.transcript?.status === 'running';
  useEffect(() => { if (!running) return; const id = setInterval(load, 10_000); return () => clearInterval(id); }, [running, load]);
  // Corrections arrive from elsewhere (an agent over MCP, someone in another window): ask every few seconds whether
  // the transcript's revision moved, and reload only then.
  const revision = data?.transcript?.revision;
  useEffect(() => {
    if (revision === undefined || running) return;
    const id = setInterval(() => {
      api<{ revision: number; status: string }>(`/api/transcribe/${encodeURIComponent(episodeId)}?head=1`).then((h) => { if (h.revision !== revision || h.status !== 'done') load(); }).catch(() => {});
    }, 4000);
    return () => clearInterval(id);
  }, [revision, running, episodeId, load]);

  const sentences = useMemo(() => data?.sentences ?? [], [data]);
  // While it plays the position is read on every frame. The audio element itself only reports it about four times
  // a second, and a word lasts a quarter of a second: with that alone the lit word is always one behind the voice.
  useEffect(() => {
    if (!playing) return;
    let id = 0;
    const tick = () => { const a = audio.current; if (a) setPos(Math.round(a.currentTime * 1000)); id = requestAnimationFrame(tick); };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing]);
  const seek = useCallback((ms: number) => {
    const a = audio.current;
    if (!a) return;
    a.currentTime = Math.max(0, ms / 1000);
    setPos(ms);
    a.play().catch(() => {});
  }, []);
  const pick = useCallback((idx: number, extend: boolean) => {
    setSel((cur) => (cur && extend ? { from: Math.min(cur.from, idx), to: Math.max(cur.to, idx) } : cur && cur.from === idx && cur.to === idx ? null : { from: idx, to: idx }));
  }, []);

  // opened at a time (a search hit, a highlight): show that sentence
  useEffect(() => {
    if (jumped.current || atMs == null || !sentences.length) return;
    jumped.current = true;
    const s = sentences.find((x) => x.endMs >= atMs) ?? sentences[sentences.length - 1];
    setTimeout(() => document.getElementById(`${dom}-${s.idx}`)?.scrollIntoView({ block: 'center' }), 50);
  }, [atMs, sentences, dom]);

  const activeIdx = useMemo(() => {
    if (!playing && pos === 0) return -1;
    let lo = 0, hi = sentences.length - 1, at = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (sentences[mid].startMs <= pos) { at = mid; lo = mid + 1; } else hi = mid - 1; }
    return at >= 0 && pos <= sentences[at].endMs + 800 ? sentences[at].idx : -1;
  }, [sentences, pos, playing]);

  const highlights = data?.highlights ?? [];
  const isMarked = useCallback((s: Sentence) => highlights.some((h) => s.endMs > h.startMs && s.startMs < h.endMs), [highlights]);
  const shown = useMemo(() => {
    const terms = norm(q).split(/\s+/).filter(Boolean);
    return terms.length ? sentences.filter((s) => { const n = norm(s.text); return terms.every((t) => n.includes(t)); }) : sentences;
  }, [sentences, q]);

  const selRange = sel ? sentences.filter((s) => s.idx >= sel.from && s.idx <= sel.to) : [];
  const save = async () => {
    if (!selRange.length) return;
    try {
      await api('/api/transcribe/highlights', { method: 'POST', json: { episodeId, startMs: selRange[0].startMs, endMs: selRange[selRange.length - 1].endMs, kind, note: note.trim() || undefined } });
      setSel(null); setNote(''); toast('Highlight uložený'); load();
    } catch (e) { toast((e as Error).message, 'err'); }
  };
  // the worker only knows voices as S1, S2 …: a click on the label gives that voice a name for this episode
  const names = useRef<Record<string, string>>({});
  names.current = data?.speakerNames ?? {};
  const nameSpeaker = useCallback(async (speaker: string) => {
    const name = await promptDialog({ title: `Kto je Rečník ${speaker.slice(1)}?`, text: 'Meno platí pre túto epizódu. Prázdne meno ho zruší.', label: 'Meno', value: names.current[speaker] ?? '', confirmLabel: 'Uložiť' });
    if (name === null) return;
    try { await api(`/api/transcribe/${encodeURIComponent(episodeId)}`, { method: 'POST', json: { speaker, name } }); load(); } catch (e) { toast((e as Error).message, 'err'); }
  }, [episodeId, load]);
  // a spelling fix of one word: the word keeps its time, so nothing else in the transcript moves
  const [fixing, setFixing] = useState<number | null>(null);
  const toggleFixing = useCallback((idx: number) => setFixing((cur) => (cur === idx ? null : idx)), []);
  const fixWord = useCallback(async (idx: number, word: number, current: string) => {
    const text = await promptDialog({ title: 'Opraviť slovo', text: 'Jedno slovo bez medzier. Jeho čas ostáva, takže titulky sa neposunú. Pridať alebo ubrať slová vie len agent cez MCP.', label: 'Slovo', value: current, confirmLabel: 'Uložiť' });
    if (text === null || text.trim() === current) return;
    try { await api(`/api/transcribe/${encodeURIComponent(episodeId)}`, { method: 'POST', json: { idx, word, text } }); load(); } catch (e) { toast((e as Error).message, 'err'); }
  }, [episodeId, load]);
  const markExtracted = async (done: boolean) => {
    try { await api('/api/transcribe/highlights', { method: 'POST', json: { episodeId, extracted: done } }); load(); } catch (e) { toast((e as Error).message, 'err'); }
  };
  const enqueue = async () => {
    try { await api('/api/transcribe', { method: 'POST', json: { action: 'add', episodeId } }); toast('Pridané do fronty'); load(); } catch (e) { toast((e as Error).message, 'err'); }
  };
  const exportAs = (f: string) => downloadTranscript(episodeId, f).catch((e) => toast((e as Error).message, 'err'));
  // the rarely used and the destructive: run it again, throw the transcript away, throw the episode's highlights away
  const more = async (v: string) => {
    if (v === 'again') {
      const edited = sentences.filter((x) => x.editedAt).length;
      if (edited && !await confirmDialog({ title: 'Prepísať znova?', text: `Nový prepis nahradí starý a stratí sa ${edited} ručne opravených viet.`, confirmLabel: 'Prepísať', danger: true })) return;
      return enqueue();
    }
    if (v === 'relabel') {
      const n = await promptDialog({ title: 'Roztriediť rečníkov znova', text: 'Koľko ľudí v epizóde hovorí? Zvučky rádia sa nerátajú. Jeden človek je hotový hneď, viacerých prejde worker medzi prepismi. Prázdne = worker počet odhadne.', label: 'Počet ľudí', value: '', confirmLabel: 'Roztriediť' });
      if (n === null) return;
      try {
        const r = await api<{ done: string[] }>(`/api/transcribe/${encodeURIComponent(episodeId)}`, { method: 'POST', json: { relabel: true, speakers: n.trim() ? Number(n) : null } });
        toast(r.done.length ? 'Rečníci upravení' : 'Čaká na worker'); load();
      } catch (e) { toast((e as Error).message, 'err'); }
      return;
    }
    const what = v === 'delT' ? { action: 'delete', title: 'Zmazať prepis?', text: 'Text tejto epizódy sa zmaže. Highlighty ostanú a epizódu môžeš prepísať znova.' }
      : { action: 'deleteHighlights', title: 'Zmazať všetky highlighty epizódy?', text: 'Zmažú sa všetky highlighty tejto epizódy, vrátane použitých a zamietnutých.' };
    if (!await confirmDialog({ title: what.title, text: what.text, confirmLabel: 'Zmazať', danger: true })) return;
    try { await api('/api/transcribe', { method: 'POST', json: { action: what.action, episodeId } }); toast('Zmazané'); load(); } catch (e) { toast((e as Error).message, 'err'); }
  };
  const go = (r: Parameters<typeof nav.go>[0]) => { onLeave?.(); nav.go(r); };

  if (err && !data) return <ErrorBox>{err}</ErrorBox>;
  if (!data) return <Loading text="Načítavam prepis…" />;
  const t = data.transcript, e = data.episode;
  const src = asset(e.audioId);
  const total = len || e.durationSec;

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3 flex-wrap">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-white">{e.title}</div>
          <div className="text-xs text-gray-400">{[e.show, dayOf(e.date), hms(e.durationSec)].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {e.showSlug && <button className="btn" onClick={() => go({ view: 'episode', slug: e.showSlug!, id: e.id })} title="Štatistiky epizódy"><FontAwesomeIcon icon={faChartLine} />Detail epizódy</button>}
          {inDrawer && <button className="btn" onClick={() => go({ view: 'transcript', id: e.id })} title="Otvoriť prepis ako stránku"><FontAwesomeIcon icon={faArrowUpRightFromSquare} />Na stránku</button>}
          {sentences.length > 0 && (
            <Select small align="right" label="Export" icon={faDownload} value={null} onChange={exportAs}
              options={EXPORTS.map((x) => ({ value: x.value, label: x.label, hint: x.hint }))} />
          )}
          <Select small align="right" label="Viac" value={null} onChange={more} options={[
            ...(data.queued ? [] : [{ value: 'again', label: t ? 'Prepísať znova' : 'Pridať do fronty', hint: 'podľa nastavení v hlavičke Prepisovne' }]),
            ...(t?.status === 'done' ? [{ value: 'relabel', label: 'Roztriediť rečníkov znova', hint: 'zadáš počet ľudí, text ostáva' }] : []),
            ...(t ? [{ value: 'delT', label: 'Zmazať prepis', hint: 'highlighty ostanú' }] : []),
            ...(highlights.length ? [{ value: 'delH', label: 'Zmazať highlighty epizódy', hint: `všetkých ${highlights.length}` }] : []),
          ]} />
        </div>
      </div>

      {!t ? (
        <Empty>
          Táto epizóda ešte nemá prepis.{' '}
          {data.queued ? 'Čaká vo fronte.' : <button className="btn ml-2" onClick={enqueue}><FontAwesomeIcon icon={faPlus} />Pridať do fronty</button>}
        </Empty>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            <Tile label="Stav" value={t.status === 'done' ? 'Hotovo' : t.status === 'failed' ? 'Chyba' : t.stalled ? 'Worker neodpovedá' : `Prepisuje sa · ${pct(t.progressSec, t.durationSec)} %`}
              tone={t.status === 'done' ? 'green' : t.status === 'failed' || t.stalled ? 'red' : 'yellow'}
              sub={[t.model, t.vad ? { sensitive: 'reč citlivo', strict: 'reč prísne', off: 'bez preskakovania' }[t.vad] : null, t.speakers ? 'rečníci' : null].filter(Boolean).join(' · ')} />
            <Tile label="Trvalo" value={t.workSec ? hms(t.workSec) : '—'} sub={`na ${hms(t.status === 'done' ? t.durationSec : t.progressSec)} audia · ${speedText(speedOf(t))}`} />
            <Tile label="Reč" value={`${pct(t.speechSec, t.durationSec)} %`} sub={`${hms(t.speechSec)} z ${hms(t.durationSec)}, zvyšok hudba a ticho`} />
            <Tile label="Slová" value={t.words.toLocaleString('sk-SK')} sub={`${sentences.length} viet · ${highlights.length} highlightov`} />
          </div>
          {t.status === 'running' && <Meter pct={pct(t.progressSec, t.durationSec)} tone="yellow" />}
          {t.status === 'failed' && (
            <div className="flex items-start gap-3 text-xs text-red-300 bg-red-900/30 rounded-md px-3 py-2">
              <div className="min-w-0 flex-1 break-words">{t.error}</div>
              {data.queued ? <span className="flex-shrink-0 text-gray-300">Čaká vo fronte na ďalší pokus.</span>
                : <button className="btn flex-shrink-0" onClick={enqueue}><FontAwesomeIcon icon={faPlus} />Skúsiť znova</button>}
            </div>
          )}
          {t.status === 'done' && !data.queued && (
            <div className="text-right -mt-1"><button className="btn-ghost" onClick={enqueue} title="Keď na epizódu príde rad, starý prepis sa nahradí novým. Highlighty ostanú."><FontAwesomeIcon icon={faPlus} />Prepísať znova</button></div>
          )}
        </>
      )}

      {src && (
        <div className={cx('sticky z-10 bg-gray-800 py-2', inDrawer ? '-top-4' : 'top-[45px]')}>
          <div className="flex items-center gap-3 p-2.5 bg-gray-900/60 rounded-lg">
            <audio ref={audio} src={src} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
              onTimeUpdate={(ev) => { if (ev.currentTarget.paused) setPos(Math.round(ev.currentTarget.currentTime * 1000)); }}
              onLoadedMetadata={(ev) => { const a = ev.currentTarget; if (isFinite(a.duration)) setLen(a.duration); if (atMs != null) a.currentTime = atMs / 1000; }} />
            <button type="button" title={playing ? 'Pauza' : 'Prehrať'} onClick={() => { const a = audio.current; if (!a) return; if (a.paused) a.play().catch(() => {}); else a.pause(); }}
              className="w-9 h-9 flex-shrink-0 rounded-full flex items-center justify-center bg-red-600 hover:bg-red-700 text-white text-xs">
              <FontAwesomeIcon icon={playing ? faPause : faPlay} className={playing ? '' : 'ml-0.5'} />
            </button>
            <div className="flex-1 min-w-0">
              <div className="flex justify-between text-xs text-gray-400 mb-1.5 tabular-nums">
                <span className="text-white font-medium">{clockMs(pos)}</span><span>{total ? hms(total) : '—'}</span>
              </div>
              <div className="relative h-1.5 bg-gray-700 rounded cursor-pointer" onClick={(ev) => {
                const b = ev.currentTarget.getBoundingClientRect();
                if (total) seek(((ev.clientX - b.left) / b.width) * total * 1000);
              }}>
                <div className="h-1.5 bg-red-500 rounded" style={{ width: `${total ? Math.min(100, (pos / 1000 / total) * 100) : 0}%` }} />
                {total > 0 && highlights.map((h) => (
                  <span key={h.id} title={h.text} className="absolute top-0 h-1.5 bg-yellow-400/90 rounded-sm"
                    style={{ left: `${(h.startMs / 1000 / total) * 100}%`, width: `max(3px, ${((h.endMs - h.startMs) / 1000 / total) * 100}%)` }} />
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {(highlights.length > 0 || t?.status === 'done') && (
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <div className="text-xs font-semibold text-white">Highlighty ({highlights.length})</div>
            {/* so nobody (person or agent) goes through the same episode twice looking for the good lines */}
            <button type="button" className="ml-auto btn-ghost" onClick={() => markExtracted(!e.extractedAt)}
              title={e.extractedAt ? `Prešiel ${e.extractedBy ?? '?'} ${new Date(e.extractedAt).toLocaleDateString('sk-SK')}. Klik vráti späť.` : 'Označ, keď sú z tejto epizódy highlighty vybraté'}>
              <FontAwesomeIcon icon={faCheck} className={e.extractedAt ? 'text-green-400' : ''} />
              {e.extractedAt ? 'Highlighty sú vybraté' : 'Označiť ako prejdené'}
            </button>
          </div>
          <div className="space-y-1.5">
            {highlights.map((h) => <HighlightItem key={h.id} h={h} onOpen={() => seek(h.startMs)} onChanged={load} />)}
          </div>
        </div>
      )}

      {sentences.length > 0 && (
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <div className="text-xs font-semibold text-white">Prepis</div>
            <SearchBox value={q} onChange={setQ} placeholder="Hľadať v prepise" className="ml-auto !py-1 w-56 max-w-full text-xs" />
          </div>
          {shown.length ? shown.map((s, i) => (
            <Line key={s.idx} s={s} dom={`${dom}-${s.idx}`} active={s.idx === activeIdx} pos={s.idx === activeIdx ? pos : 0}
              who={s.speaker && s.speaker !== shown[i - 1]?.speaker ? (data.speakerNames[s.speaker] ?? `Rečník ${s.speaker.slice(1)}`) : ''}
              selected={!!sel && s.idx >= sel.from && s.idx <= sel.to} marked={isMarked(s)} fixing={fixing === s.idx} onSeek={seek} onPick={pick} onName={nameSpeaker} onFixing={toggleFixing} onFix={fixWord} />
          )) : <Empty>Nič sa nenašlo.</Empty>}
        </div>
      )}
      {t?.status === 'done' && !sentences.length && <Empty>V nahrávke sa nenašla žiadna reč (samá hudba alebo ticho).</Empty>}

      {sel && selRange.length > 0 && (
        <div className="sticky bottom-0 z-10 bg-gray-900 border border-gray-700 rounded-lg p-3 space-y-2 shadow-2xl">
          <div className="flex items-center gap-2 text-xs text-gray-400 flex-wrap">
            <span className="font-semibold text-white">Nový highlight</span>
            <span className="tabular-nums">{clockMs(selRange[0].startMs)} – {clockMs(selRange[selRange.length - 1].endMs)} ({Math.round((selRange[selRange.length - 1].endMs - selRange[0].startMs) / 1000)} s)</span>
            <button className="btn-ghost" onClick={() => seek(selRange[0].startMs)}><FontAwesomeIcon icon={faPlay} />Vypočuť</button>
            <span className="ml-auto flex items-center gap-1">
              <button className="btn-ghost" disabled={sel.to <= sel.from} onClick={() => setSel({ from: sel.from, to: Math.max(sel.from, sel.to - 1) })}><FontAwesomeIcon icon={faMinus} />veta</button>
              <button className="btn-ghost" onClick={() => setSel({ from: sel.from, to: Math.min(sentences[sentences.length - 1].idx, sel.to + 1) })}><FontAwesomeIcon icon={faPlus} />veta</button>
            </span>
          </div>
          <div className="text-sm text-white line-clamp-3">{selRange.map((s) => s.text).join(' ')}</div>
          <div className="flex items-center gap-2 flex-wrap">
            <Segmented value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k.value, label: k.label }))} />
            <input className="field flex-1 min-w-[10rem] !py-1.5" placeholder="Poznámka: prečo je to dobré" value={note} onChange={(ev) => setNote(ev.target.value)} />
            <button className="btn" title="Otvoriť tento úsek v Strihu ako nový klip (bez uloženia highlightu)" onClick={() => go({ view: 'editor', params: { episode: episodeId, from: String(selRange[0].startMs), to: String(selRange[selRange.length - 1].endMs) } })}><FontAwesomeIcon icon={faScissors} />Do strihu</button>
            <button className="btn" onClick={() => setSel(null)}>Zrušiť</button>
            <button className="btn-primary !py-1.5" onClick={save}>Uložiť</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Throws away everything the Prepisovňa has on an episode: transcript, highlights, speaker names, its marks. */
async function resetEpisode(episodeId: string): Promise<boolean> {
  if (!await confirmDialog({
    title: 'Zmazať všetko o tejto epizóde?', confirmLabel: 'Zmazať všetko', danger: true,
    text: 'Zmaže sa prepis, všetky highlighty, mená rečníkov aj značka, že bola prejdená. Epizóda bude, ako keby sa nikdy neprepisovala.',
  })) return false;
  try { await api('/api/transcribe', { method: 'POST', json: { action: 'reset', episodeId } }); toast('Zmazané'); return true; }
  catch (e) { toast((e as Error).message, 'err'); return false; }
}
const ResetButton = ({ onClick }: { onClick: () => void }) => (
  <button type="button" onClick={onClick} title="Zmazať prepis, highlighty a celú históriu epizódy"
    className="w-8 h-8 rounded-md text-gray-400 hover:text-red-400 hover:bg-gray-700 flex-shrink-0"><FontAwesomeIcon icon={faTrash} /></button>
);

/** The transcript as a panel from the right, over whatever screen asked for it. */
export function TranscriptDrawer({ episodeId, atMs, onClose }: { episodeId: string; atMs?: number; onClose: () => void }) {
  return (
    <Drawer title="Prepis" subtitle="Klik na čas prehrá od vety, hviezdička označí highlight" onClose={onClose} width={760}
      actions={<ResetButton onClick={async () => { if (await resetEpisode(episodeId)) onClose(); }} />}>
      <TranscriptPanel episodeId={episodeId} atMs={atMs} inDrawer onLeave={onClose} />
    </Drawer>
  );
}

/** The transcript as its own page: #/transcripts/<episode>?t=<ms> */
export function TranscriptPage({ episodeId, atMs }: { episodeId: string; atMs?: number }) {
  const nav = useNav();
  const [title, setTitle] = useState('…');
  return (
    <>
      <PageBar crumbs={[{ label: 'Prepisovňa', go: () => nav.go({ view: 'transcripts' }) }, { label: title }]}>
        <ResetButton onClick={async () => { if (await resetEpisode(episodeId)) nav.go({ view: 'transcripts' }); }} />
      </PageBar>
      <Card><TranscriptPanel episodeId={episodeId} atMs={atMs} onLoaded={(d) => setTitle(d.episode.title)} /></Card>
    </>
  );
}
