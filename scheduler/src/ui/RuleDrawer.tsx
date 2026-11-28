'use client';
// Drawer to create or edit one rule (when a segment plays). Used from the calendar and from a segment's drawer.
import { useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faTrash, faRotate, faCalendarDay } from '@fortawesome/free-solid-svg-icons';
import { api, DAYS, hhmm, parseHhmm, type Rule, type Segment } from './api';
import { DateField, Drawer, Field, NumberField, Segmented, Select, TimeField, ymd } from './controls';
import { confirmDialog, toast } from './dialogs';
import { useNav } from './nav';

export interface RuleForm {
  segmentId: number | null; stream: string; name: string; repeat: 'weekly' | 'once'; days: number[]; date: string;
  start: string; lengthMin: number; priority: number; until: string;
}

export const ruleToForm = (r: Rule): RuleForm => ({
  segmentId: r.segmentId, stream: r.stream, name: r.name, repeat: r.repeat, days: JSON.parse(r.days), date: r.date ?? '', start: hhmm(r.startMinute),
  lengthMin: r.lengthMin, priority: r.priority, until: r.repeat === 'weekly' && r.expiresAt ? ymd(new Date(r.expiresAt)) : '',
});

export const formToBody = (f: RuleForm, fallbackName = '') => ({
  segmentId: f.segmentId, stream: f.stream, name: f.name.trim() || fallbackName, days: f.days, date: f.date || null, startMinute: parseHhmm(f.start), lengthMin: f.lengthMin,
  repeat: f.repeat, priority: f.priority, until: f.until ? new Date(`${f.until}T23:59:59`).getTime() : null,
});

/** Segments this user may put on air: not a Default, and their own (or any, with "manage all"). */
export function useSchedulable(segs: Segment[]) {
  const { me } = useNav();
  return segs.filter((s) => s.kind === 'playlist' && !s.isDefault && (me.manageAll || s.ownerId === me.id));
}

export default function RuleDrawer({ rule, init, segments, lockSegment, stream, onClose, onSaved }: {
  rule?: Rule; init?: Partial<RuleForm>; segments: Segment[]; lockSegment?: boolean; stream: string; onClose: () => void; onSaved: () => void;
}) {
  const nav = useNav();
  const streams = nav.streams.filter((s) => s.canProgram);
  const mine = useSchedulable(segments);
  const [f, setF] = useState<RuleForm>(() => ({
    segmentId: null, stream, name: '', repeat: 'weekly', days: [], date: '', start: '07:00', lengthMin: 60, priority: 1, until: '',
    ...(rule ? ruleToForm(rule) : {}), ...init,
  }));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const up = (p: Partial<RuleForm>) => { setErr(''); setF({ ...f, ...p }); };
  const seg = segments.find((s) => s.id === f.segmentId);
  const end = hhmm((parseHhmm(f.start) + f.lengthMin) % 1440);

  const save = async () => {
    if (f.segmentId == null) return setErr('Vyber segment.');
    setBusy(true);
    try {
      await api(rule ? `/api/rules/${rule.id}` : '/api/rules', { method: rule ? 'PUT' : 'POST', json: formToBody(f, seg?.name) });
      toast(rule ? 'Pravidlo uložené.' : 'Pravidlo pridané.');
      onSaved(); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!rule || !await confirmDialog({ title: `Zmazať pravidlo „${rule.name}“?`, text: 'Segment v tomto čase prestane hrať. Segment samotný ostane.', danger: true })) return;
    try { await api(`/api/rules/${rule.id}`, { method: 'DELETE' }); toast('Pravidlo zmazané.'); onSaved(); onClose(); } catch (e) { setErr((e as Error).message); }
  };

  return (
    <Drawer width={440} onClose={onClose} title={rule ? 'Upraviť pravidlo' : 'Nové pravidlo'} subtitle={`kedy segment hrá na /${f.stream}.mp3`}
      icon={<span className="w-3 h-8 rounded-sm flex-shrink-0" style={{ background: seg?.color ?? '#4b5563' }} />}
      footer={<>
        <button className="btn-primary py-1.5 text-xs" disabled={busy} onClick={save}>{rule ? 'Uložiť' : 'Pridať pravidlo'}</button>
        <button className="btn-ghost" onClick={onClose}>Zrušiť</button>
        <span className="flex-1" />
        {rule && <button className="btn-ghost hover:text-red-400" onClick={remove}><FontAwesomeIcon icon={faTrash} /> Zmazať</button>}
      </>}>
      <div className="space-y-4">
        {!lockSegment && (
          <Field label="Segment">
            <Select value={f.segmentId} placeholder="Vybrať segment…" disabled={!!rule} onChange={(v) => up({ segmentId: v })}
              options={(rule ? segments : mine).map((s) => ({ value: s.id, text: s.name, hint: s.orderMode === 'sequence' ? `zostava · ${s.slots.length} slotov` : `${s.songIds.length} skladieb`, label: <span className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: s.color }} />{s.name}</span> }))} />
            {!rule && !mine.length && <span className="text-xs text-gray-500">Nemáš žiadny vlastný segment. Vytvor ho v Segmentoch.</span>}
          </Field>
        )}
        <Field label="Názov pravidla">
          <input className="field" placeholder={seg?.name ?? 'napr. RÁNO'} value={f.name} maxLength={40} onChange={(e) => up({ name: e.target.value })} />
        </Field>
        {streams.length > 1 && (
          <Field label="Mountpoint">
            <Select value={f.stream} onChange={(v) => up({ stream: v })} options={streams.map((s) => ({ value: s.name, label: `/${s.name}.mp3`, hint: s.title }))} />
          </Field>
        )}
        <Field label="Opakovanie">
          <Segmented value={f.repeat} onChange={(v) => up({ repeat: v })} options={[{ value: 'weekly', label: 'Každý týždeň', icon: faRotate }, { value: 'once', label: 'Jednorazovo', icon: faCalendarDay }]} />
        </Field>
        {f.repeat === 'weekly' ? (
          <Field label="Dni">
            <div className="grid grid-cols-7 gap-1">
              {DAYS.map((d, i) => (
                <button key={d} type="button" className={`py-2 text-xs rounded-lg transition ${f.days.includes(i + 1) ? 'bg-red-500 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'}`}
                  onClick={() => up({ days: f.days.includes(i + 1) ? f.days.filter((x) => x !== i + 1) : [...f.days, i + 1] })}>{d}</button>
              ))}
            </div>
          </Field>
        ) : (
          <Field label="Dátum"><DateField value={f.date} onChange={(v) => up({ date: v })} /></Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Začiatok"><TimeField value={f.start} onChange={(v) => up({ start: v })} /></Field>
          <Field label={`Dĺžka · končí ${end}`}><NumberField value={f.lengthMin} min={1} max={1440} step={15} suffix="min" onChange={(v) => up({ lengthMin: v })} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Priorita"><NumberField value={f.priority} min={1} max={999} onChange={(v) => up({ priority: v })} /></Field>
          {f.repeat === 'weekly' && <Field label="Platí do (nepovinné)"><DateField value={f.until} clearable placeholder="bez konca" onChange={(v) => up({ until: v })} /></Field>}
        </div>
        <p className="text-xs text-gray-500 leading-relaxed">Pri prekrytí hrá vyššia priorita (Default má 0). Pieseň, ktorá práve hrá, sa vždy dohrá.</p>
        {err && <div className="rounded-md bg-red-900/50 p-3 text-sm text-red-200">{err}</div>}
      </div>
    </Drawer>
  );
}
