'use client';
// Drawer for the two calendar blocks that are not playlists:
//   single  one file played from start to end (created by dropping a track or CMS episode on the calendar; edited here)
//   live    a marker saying which episode the studio broadcast is (created and edited here)
import { useEffect, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faTrash, faRotate, faCalendarDay, faTriangleExclamation, faFileAudio, faTowerBroadcast, faCheck } from '@fortawesome/free-solid-svg-icons';
import { api, DAYS, dur, hhmm, outsideWindows, parseHhmm, type BroadcastWindow, type CmsEpisode, type Rule, type Segment } from './api';
import { Checkbox, DateField, Drawer, Field, NumberField, SearchBox, Segmented, TimeField } from './controls';
import { confirmDialog, toast } from './dialogs';

export interface BlockInit { date: string; days: number[]; start: string; lengthMin: number }

const isoDay = (ymd: string) => { const [y, m, d] = ymd.split('-').map(Number); return ((new Date(y, m - 1, d).getDay() + 6) % 7) + 1; };

/** CMS episodes, newest first, searchable. */
export function useCmsEpisodes(q: string, enabled = true) {
  const [list, setList] = useState<CmsEpisode[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!enabled) return;
    let off = false;
    const id = setTimeout(() => {
      api<CmsEpisode[]>(`/api/cms/episodes?q=${encodeURIComponent(q)}`).then((l) => { if (!off) { setList(l); setErr(''); } }).catch((e) => { if (!off) setErr(e.message); });
    }, q ? 300 : 0);
    return () => { off = true; clearTimeout(id); };
  }, [q, enabled]);
  return { list, err };
}

export const episodeDate = (d: string | null) => (d ? new Date(d).toLocaleDateString('sk-SK', { day: 'numeric', month: 'numeric', year: 'numeric' }) : '');

export default function BlockDrawer({ kind, rule, seg, init, stream, windows, onClose, onSaved }: {
  kind: 'single' | 'live'; rule?: Rule; seg?: Segment; init?: BlockInit; stream: string; windows: BroadcastWindow[]; onClose: () => void; onSaved: () => void;
}) {
  const [f, setF] = useState(() => ({
    title: seg?.name ?? '', episodeId: seg?.episodeId ?? null as string | null,
    repeat: rule?.repeat ?? 'once' as 'weekly' | 'once', days: rule ? JSON.parse(rule.days) as number[] : init?.days ?? [], date: rule?.date ?? init?.date ?? '',
    start: rule ? hhmm(rule.startMinute) : init?.start ?? '20:00', lengthMin: rule?.lengthMin ?? init?.lengthMin ?? 60, punctual: rule?.punctual ?? true,
  }));
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const up = (p: Partial<typeof f>) => { setErr(''); setF({ ...f, ...p }); };
  const eps = useCmsEpisodes(q, kind === 'live');
  const startMinute = parseHhmm(f.start);
  const checkDays = f.repeat === 'weekly' ? f.days : f.date ? [isoDay(f.date)] : [];
  const outside = windows.length > 0 && checkDays.some((d) => outsideWindows(windows, d, startMinute, f.lengthMin));
  const live = kind === 'live';

  const save = async () => {
    setBusy(true);
    const body = {
      kind, stream, title: f.title, episodeId: f.episodeId, repeat: f.repeat, days: f.days, date: f.date || null, startMinute, lengthMin: f.lengthMin,
      punctual: f.punctual, name: f.title, priority: 1,
    };
    try {
      await api(rule ? `/api/rules/${rule.id}` : '/api/blocks', { method: rule ? 'PUT' : 'POST', json: body });
      toast(outside ? 'Uložené, ale mimo povoleného vysielacieho času.' : 'Uložené.', outside ? 'err' : 'ok');
      onSaved(); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!rule || !await confirmDialog({ title: `Odstrániť „${seg?.name ?? rule.name}“ z kalendára?`, text: live ? 'Zmizne len označenie v kalendári.' : 'Súbor sa neodvysiela. V knižnici ostane.', confirmLabel: 'Odstrániť', danger: true })) return;
    try { await api(`/api/rules/${rule.id}`, { method: 'DELETE' }); toast('Odstránené z kalendára.'); onSaved(); onClose(); } catch (e) { setErr((e as Error).message); }
  };

  return (
    <Drawer width={460} onClose={onClose}
      title={live ? (rule ? 'Živé vysielanie' : 'Nové živé vysielanie') : 'Súbor v kalendári'}
      subtitle={live ? 'len označenie, čo sa vysiela zo štúdia: nič neprehráva' : `hrá od začiatku do konca · ${f.lengthMin} min · nad všetkými playlistami`}
      icon={<span className={`w-8 h-8 rounded-md flex items-center justify-center text-xs ${live ? 'bg-red-500/20 text-red-400' : 'bg-cyan-500/20 text-cyan-300'}`}><FontAwesomeIcon icon={live ? faTowerBroadcast : faFileAudio} /></span>}
      footer={<>
        <button className="btn-primary py-1.5 text-xs" disabled={busy} onClick={save}>{rule ? 'Uložiť' : 'Pridať do kalendára'}</button>
        <button className="btn-ghost" onClick={onClose}>Zrušiť</button>
        <span className="flex-1" />
        {rule && <button className="btn-ghost hover:text-red-400" onClick={remove}><FontAwesomeIcon icon={faTrash} /> Odstrániť</button>}
      </>}>
      <div className="space-y-4">
        {outside && (
          <div className="flex items-start gap-2.5 rounded-md bg-amber-500/10 border border-amber-500/40 p-3 text-xs text-amber-200">
            <FontAwesomeIcon icon={faTriangleExclamation} className="mt-0.5" />
            <span>Tento čas je mimo povolených vysielacích časov. Uložiť sa dá, v kalendári bude označené ako nepovolené.</span>
          </div>
        )}
        <Field label={live ? 'Názov (čo uvidia poslucháči)' : 'Názov (čo uvidia poslucháči)'}>
          <input className="field" value={f.title} maxLength={60} placeholder={live ? 'napr. Okno do duše' : ''} onChange={(e) => up({ title: e.target.value })} />
        </Field>

        {live && (
          <Field label="Epizóda z CMS (nepovinné)">
            <SearchBox value={q} onChange={setQ} placeholder="Hľadať epizódu v CMS…" />
            <div className="mt-1.5 max-h-56 overflow-auto space-y-1 bg-gray-900/40 rounded-lg p-1.5">
              {eps.list?.map((e) => {
                const on = e.id === f.episodeId;
                return (
                  <button key={e.id} type="button" onClick={() => up(on ? { episodeId: null } : { episodeId: e.id, title: f.title.trim() ? f.title : e.title })}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-left transition ${on ? 'bg-red-500/15' : 'hover:bg-gray-700/60'}`}>
                    <span className="flex-1 min-w-0 truncate text-sm text-white">{e.title}</span>
                    <span className="text-[11px] text-gray-400 whitespace-nowrap">{episodeDate(e.date)}</span>
                    {on && <FontAwesomeIcon icon={faCheck} className="text-[10px] text-red-400" />}
                  </button>
                );
              })}
              {eps.err && <div className="text-xs text-red-300 p-2">{eps.err}</div>}
              {!eps.list && !eps.err && <div className="text-xs text-gray-500 p-2">Načítavam…</div>}
              {eps.list && !eps.list.length && <div className="text-xs text-gray-500 p-2">Nič sa nenašlo.</div>}
            </div>
            {f.episodeId && !eps.list?.some((e) => e.id === f.episodeId) && <span className="text-xs text-gray-400">Vybraná epizóda č. {f.episodeId}</span>}
          </Field>
        )}

        {live && (
          <Field label="Opakovanie">
            <Segmented value={f.repeat} onChange={(v) => up({ repeat: v })} options={[{ value: 'once', label: 'Jednorazovo', icon: faCalendarDay }, { value: 'weekly', label: 'Každý týždeň', icon: faRotate }]} />
          </Field>
        )}
        {f.repeat === 'weekly' ? (
          <Field label="Dni">
            <div className="grid grid-cols-7 gap-1">
              {DAYS.map((d, i) => (
                <button key={d} type="button" className={`py-2 text-xs rounded-lg transition ${f.days.includes(i + 1) ? 'bg-red-500 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                  onClick={() => up({ days: f.days.includes(i + 1) ? f.days.filter((x) => x !== i + 1) : [...f.days, i + 1] })}>{d}</button>
              ))}
            </div>
          </Field>
        ) : <Field label="Dátum"><DateField value={f.date} onChange={(v) => up({ date: v })} /></Field>}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Začiatok"><TimeField value={f.start} onChange={(v) => up({ start: v })} /></Field>
          {live
            ? <Field label={`Dĺžka · končí ${hhmm((startMinute + f.lengthMin) % 1440)}`}><NumberField value={f.lengthMin} min={5} max={1440} step={15} suffix="min" onChange={(v) => up({ lengthMin: v })} /></Field>
            : <Field label="Koniec"><div className="field text-gray-400 tabular-nums">{hhmm((startMinute + f.lengthMin) % 1440)} · {dur(f.lengthMin * 60)}</div></Field>}
        </div>

        {live
          ? <p className="text-xs text-gray-500 leading-relaxed">Začiatok a koniec nemusia sedieť na minútu. Naživo je vtedy, keď sa štúdio naozaj pripojí; toto označenie len hovorí, ktorá relácia to je (platí aj 15 minút pred a po).</p>
          : <>
            <Checkbox checked={f.punctual} onChange={(v) => up({ punctual: v })} label={<span className="text-sm text-gray-200">Začať presne na čas</span>} />
            <p className="text-xs text-gray-500 leading-relaxed -mt-2">{f.punctual ? 'Skladba, ktorá práve hrá, sa v tomto čase utne.' : 'Počká sa, kým dohrá práve hrajúca skladba (môže začať o pár minút neskôr).'}</p>
          </>}
        {err && <div className="rounded-md bg-red-900/50 p-3 text-sm text-red-200">{err}</div>}
      </div>
    </Drawer>
  );
}
