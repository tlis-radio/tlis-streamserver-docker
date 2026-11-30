'use client';
// One highlight, the same in the Prepisovňa list and inside a transcript: kind, state (changed right here), tags,
// the text and where it is. Used and rejected ones are dimmed: they stay, so the same line is not picked twice.
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faPlay, faTag, faTrash } from '@fortawesome/free-solid-svg-icons';
import { api } from './api';
import { Select } from './controls';
import { confirmDialog, promptDialog, toast } from './dialogs';
import { Badge, cx } from './kit';
import { STATES, clockMs, isOpen, kindOf, stateOf, type Highlight, type HighlightState } from './transcripts';

export function HighlightItem({ h, showEpisode, onOpen, openTitle = 'Prehrať', onChanged }: {
  h: Highlight; showEpisode?: boolean;
  /** the round button: play it (inside a transcript) or open its transcript at that time (in the list) */
  onOpen: () => void; openTitle?: string; onChanged: () => void;
}) {
  const patch = async (body: Record<string, unknown>) => {
    try { await api(`/api/transcribe/highlights?id=${h.id}`, { method: 'PATCH', json: body }); onChanged(); } catch (e) { toast((e as Error).message, 'err'); }
  };
  const editTags = async () => {
    const v = await promptDialog({ title: 'Tagy highlightu', text: 'Oddelené čiarkou, napr. „reels, internát, silvester“.', label: 'Tagy', value: h.tags.join(', '), confirmLabel: 'Uložiť' });
    if (v !== null) patch({ tags: v.split(',') });
  };
  const remove = async () => {
    if (!await confirmDialog({ title: 'Zmazať highlight?', text: 'Ak len nie je dobrý, radšej mu daj stav Zamietnutý: ostane v zozname a nikto ho nenájde znova.', confirmLabel: 'Zmazať', danger: true })) return;
    try { await api(`/api/transcribe/highlights?id=${h.id}`, { method: 'DELETE' }); onChanged(); } catch (e) { toast((e as Error).message, 'err'); }
  };
  return (
    <div className={cx('row-static !items-start', !isOpen(h) && 'opacity-55')}>
      <button type="button" title={openTitle} onClick={onOpen} className="w-7 h-7 flex-shrink-0 rounded-full bg-gray-600 hover:bg-red-600 text-white text-[10px]"><FontAwesomeIcon icon={faPlay} className="ml-0.5" /></button>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[11px] text-gray-400 flex-wrap">
          <Badge tone={kindOf(h.kind).tone}>{kindOf(h.kind).label}</Badge>
          <Badge tone={stateOf(h.status).tone}>{stateOf(h.status).label}</Badge>
          <span className="tabular-nums">{clockMs(h.startMs)} · {Math.round((h.endMs - h.startMs) / 1000)} s</span>
          {showEpisode && <button type="button" onClick={onOpen} className="truncate hover:text-white max-w-full">{[h.show, h.title].filter(Boolean).join(' · ')}</button>}
        </div>
        <div className={cx('text-sm text-white mt-1', h.status === 'rejected' && 'line-through decoration-gray-500')}>{h.text}</div>
        {(h.note || h.createdByName) && <div className="text-xs text-gray-400 mt-0.5">{[h.note, h.createdByName].filter(Boolean).join(' · ')}</div>}
        {h.tags.length > 0 && <div className="flex flex-wrap gap-1 mt-1">{h.tags.map((t) => <span key={t} className="badge">#{t}</span>)}</div>}
      </div>
      <div className="flex items-center gap-0.5 flex-shrink-0">
        <Select small align="right" label="Stav" value={h.status} onChange={(s: HighlightState) => patch({ status: s })}
          options={STATES.map((s) => ({ value: s.value, label: s.label }))} />
        <button type="button" className="btn-ghost" title="Tagy" onClick={editTags}><FontAwesomeIcon icon={faTag} /></button>
        <button type="button" className="btn-ghost hover:!text-red-400" title="Zmazať" onClick={remove}><FontAwesomeIcon icon={faTrash} /></button>
      </div>
    </div>
  );
}
