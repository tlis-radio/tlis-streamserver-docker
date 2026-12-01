'use client';
// One highlight, the same in the Prepisovňa list and inside a transcript: kind, state (changed right here), tags,
// the text and where it is. Used and rejected ones are dimmed: they stay, so the same line is not picked twice.
// `compact` is one line of a list (the start of the text); a click unfolds the rest.
import { useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronDown, faChevronRight, faPlay, faScissors, faTag, faTrash } from '@fortawesome/free-solid-svg-icons';
import { api } from './api';
import { Select } from './controls';
import { confirmDialog, promptDialog, toast } from './dialogs';
import { Badge, cx } from './kit';
import { useNav } from './nav';
import { STATES, clockMs, isOpen, kindOf, stateOf, type Highlight, type HighlightState } from './transcripts';

export function HighlightItem({ h, showEpisode, compact, onOpen, openTitle = 'Prehrať', onChanged }: {
  h: Highlight; showEpisode?: boolean; compact?: boolean;
  /** the round button: play it (inside a transcript) or open its transcript at that time (in the list) */
  onOpen: () => void; openTitle?: string; onChanged: () => void;
}) {
  const nav = useNav();
  const [unfolded, setUnfolded] = useState(false);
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
  const play = (
    <button type="button" title={openTitle} onClick={(e) => { e.stopPropagation(); onOpen(); }}
      className={cx('flex-shrink-0 rounded-full bg-gray-600 hover:bg-red-600 text-white', compact ? 'w-6 h-6 text-[9px]' : 'w-7 h-7 text-[10px]')}><FontAwesomeIcon icon={faPlay} className="ml-0.5" /></button>
  );
  const actions = (
    <div className="flex items-center gap-0.5 flex-shrink-0" onClick={(e) => e.stopPropagation()}>
      <Select small align="right" label="Stav" value={h.status} onChange={(s: HighlightState) => patch({ status: s })}
        options={STATES.map((s) => ({ value: s.value, label: s.label }))} />
      <button type="button" className="btn-ghost" title="Urobiť z toho klip v Strihu" onClick={() => nav.go({ view: 'editor', params: { episode: h.episodeId, from: String(h.startMs), to: String(h.endMs) } })}><FontAwesomeIcon icon={faScissors} /></button>
      <button type="button" className="btn-ghost" title="Tagy" onClick={editTags}><FontAwesomeIcon icon={faTag} /></button>
      <button type="button" className="btn-ghost hover:!text-red-400" title="Zmazať" onClick={remove}><FontAwesomeIcon icon={faTrash} /></button>
    </div>
  );
  const details = (
    <>
      <div className={cx('text-sm text-white', h.status === 'rejected' && 'line-through decoration-gray-500')}>{h.text}</div>
      {(h.note || h.createdByName) && <div className="text-xs text-gray-400 mt-0.5">{[h.note, h.createdByName].filter(Boolean).join(' · ')}</div>}
      {h.tags.length > 0 && <div className="flex flex-wrap gap-1 mt-1">{h.tags.map((t) => <span key={t} className="badge">#{t}</span>)}</div>}
    </>
  );

  if (compact) {
    return (
      <div className={cx('border-b border-gray-700/50 last:border-b-0', !isOpen(h) && 'opacity-55')}>
        <div className="flex items-center gap-2 px-3 py-1.5 cursor-pointer hover:bg-gray-700/30" onClick={() => setUnfolded(!unfolded)}>
          <FontAwesomeIcon icon={unfolded ? faChevronDown : faChevronRight} className="w-2.5 text-[9px] text-gray-500 flex-shrink-0" />
          {play}
          <Badge tone={kindOf(h.kind).tone}>{kindOf(h.kind).label}</Badge>
          <Badge tone={stateOf(h.status).tone}>{stateOf(h.status).label}</Badge>
          <span className={cx('min-w-0 flex-1 truncate text-sm text-gray-100', h.status === 'rejected' && 'line-through decoration-gray-500')}>{h.text}</span>
          {showEpisode && <span className="hidden lg:block w-56 flex-shrink-0 truncate text-[11px] text-gray-500 text-right">{h.title}</span>}
          <span className="w-20 flex-shrink-0 text-right text-[11px] text-gray-400 tabular-nums">{clockMs(h.startMs)} · {Math.round((h.endMs - h.startMs) / 1000)} s</span>
        </div>
        {unfolded && (
          <div className="flex items-start gap-3 pl-[52px] pr-3 pb-2.5">
            <div className="min-w-0 flex-1">
              {details}
              {showEpisode && <button type="button" onClick={onOpen} className="block text-[11px] text-gray-400 hover:text-white mt-1 text-left">{[h.show, h.title].filter(Boolean).join(' · ')} →</button>}
            </div>
            {actions}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={cx('row-static !items-start', !isOpen(h) && 'opacity-55')}>
      {play}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[11px] text-gray-400 flex-wrap mb-1">
          <Badge tone={kindOf(h.kind).tone}>{kindOf(h.kind).label}</Badge>
          <Badge tone={stateOf(h.status).tone}>{stateOf(h.status).label}</Badge>
          <span className="tabular-nums">{clockMs(h.startMs)} · {Math.round((h.endMs - h.startMs) / 1000)} s</span>
          {showEpisode && <button type="button" onClick={onOpen} className="truncate hover:text-white max-w-full">{[h.show, h.title].filter(Boolean).join(' · ')}</button>}
        </div>
        {details}
      </div>
      {actions}
    </div>
  );
}
