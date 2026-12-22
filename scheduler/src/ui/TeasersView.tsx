'use client';
// Teasers of one mountpoint: ads for events. Each plays between songs, with its jingle before it, until its end date
// (lib/teasers.ts). A card opens the editor in a drawer.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBell, faBullhorn, faPlus, faTrash, faUpload } from '@fortawesome/free-solid-svg-icons';
import { api, clock, dateSk, dur, timeLeft, type Teaser, type Track } from './api';
import { Checkbox, DateField, Drawer, Field, NumberField, Select, ymd } from './controls';
import { confirmDialog, toast } from './dialogs';
import { FilterBar } from './kit';
import { useLive } from './live';
import { streamCrumbs, useNav } from './nav';
import { PlayButton, PreviewBar } from './preview';
import { DropTarget, DropZone, UploadProgress, usePreventWindowDrop, useUploader } from './upload';

export default function TeasersView() {
  const nav = useNav();
  const stream = nav.route.stream!;
  const can = !!nav.streams.find((s) => s.name === stream)?.canProgram;
  const [list, setList] = useState<Teaser[] | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [open, setOpen] = useState<number | 'new' | null>(null);
  const load = useCallback(async () => {
    try {
      const [t, l] = await Promise.all([api<Teaser[]>(`/api/teasers?stream=${encodeURIComponent(stream)}`), api<Track[]>('/api/tracks')]);
      setList(t); setTracks(l);
    } catch (e) { toast((e as Error).message, 'err'); }
  }, [stream]);
  useEffect(() => { load(); }, [load]);
  useLive(['teasers', 'library'], load);
  usePreventWindowDrop();

  const byId = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const now = Date.now();
  const groups = [
    { title: 'Hrajú', list: (list ?? []).filter((t) => t.endsAt > now) },
    { title: 'Skončené', list: (list ?? []).filter((t) => t.endsAt <= now).reverse() },
  ].filter((g) => g.list.length);
  const mine = (t: Teaser) => can && (nav.me.manageAll || t.createdBy === nav.me.id);
  const cur = typeof open === 'number' ? list?.find((t) => t.id === open) : undefined;

  return (
    <>
      <FilterBar crumbs={streamCrumbs(nav, 'teasers')}>
        {can && <button className="btn-primary py-1.5 text-xs" onClick={() => setOpen('new')}><FontAwesomeIcon icon={faPlus} /> Nový teaser</button>}
      </FilterBar>
      <div className="page-pad space-y-4">
        {groups.map((g) => (
          <section key={g.title}>
            <h2 className="text-xs font-semibold text-white uppercase tracking-wide mb-2">{g.title}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {g.list.map((t) => {
                const over = t.endsAt <= now, waits = !!t.startsAt && t.startsAt > now;
                const ad = byId.get(t.trackId);
                return (
                  <div key={t.id} onClick={() => mine(t) && setOpen(t.id)} className={`bg-gray-800 rounded-lg p-4 transition ${mine(t) ? 'cursor-pointer hover:bg-gray-700/70' : ''} ${over || !t.enabled ? 'opacity-60' : ''}`}>
                    <div className="flex items-start gap-3">
                      {ad && <PlayButton track={ad} />}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-white truncate">{t.name}</div>
                        <div className="text-xs text-gray-400 truncate">{ad ? dur(ad.durationSec) : '—'}{t.jingleId && <><FontAwesomeIcon icon={faBell} className="mx-1.5 text-[10px] text-orange-400/80" />{byId.get(t.jingleId)?.title}</>}</div>
                      </div>
                      <div className="text-right whitespace-nowrap leading-tight">
                        <div className="text-xs font-medium text-red-400">{!t.enabled ? 'vypnutý' : over ? 'skončil' : waits ? `začne o ${timeLeft(t.startsAt! - now)}` : `ešte ${timeLeft(t.endsAt - now)}`}</div>
                        <div className="text-[11px] text-gray-500">{waits ? `${dateSk(t.startsAt!)} – ` : 'do '}{dateSk(t.endsAt)}</div>
                      </div>
                    </div>
                    {ad && <PreviewBar track={ad} />}
                    <div className="flex items-center gap-3 mt-3 text-xs text-gray-500 whitespace-nowrap">
                      <span>max. raz za {t.everyMin} min</span>
                      <span className="truncate">{t.plays ? `hral ${t.plays}× · naposledy ${dateSk(t.lastPlayedAt!)} ${clock(t.lastPlayedAt!)}` : 'ešte nehral'}</span>
                      <span className="flex-1" />{t.ownerName && <span className="truncate">{t.ownerName}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
        {list && !list.length && <div className="empty"><FontAwesomeIcon icon={faBullhorn} className="mr-2" />Zatiaľ žiadny teaser.</div>}
      </div>
      {(open === 'new' || cur) && <TeaserDrawer key={String(open)} teaser={cur} stream={stream} tracks={tracks} onClose={() => setOpen(null)} onSaved={load} />}
    </>
  );
}

const day = (ms: number | null | undefined) => (ms ? ymd(new Date(ms)) : '');

function TeaserDrawer({ teaser, stream, tracks, onClose, onSaved }: { teaser?: Teaser; stream: string; tracks: Track[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: teaser?.name ?? '', trackId: teaser?.trackId ?? 0, jingleId: teaser?.jingleId ?? 0, from: day(teaser?.startsAt), to: day(teaser?.endsAt),
    everyMin: teaser?.everyMin ?? 60, enabled: teaser?.enabled ?? true,
  });
  const [extra, setExtra] = useState<Track[]>([]); // uploaded here
  const [busy, setBusy] = useState(false);
  const up = useUploader();
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const lib = useMemo(() => [...extra.filter((e) => !tracks.some((t) => t.id === e.id)), ...tracks], [tracks, extra]);
  // ads are recordings or jingles; music stays out of the list (unless it is what is chosen now)
  const options = (kinds: Track['kind'][], keep: number) => lib.filter((t) => kinds.includes(t.kind) || t.id === keep).map((t) => ({ value: t.id, label: t.title, hint: dur(t.durationSec) }));
  const ad = lib.find((t) => t.id === f.trackId);

  const upload = async (files: File[]) => {
    const [t] = await up.upload(files.slice(0, 1), 'recording', 'Teasery');
    if (t) { setExtra((e) => [t, ...e]); set({ trackId: t.id, name: f.name || t.title }); }
  };
  const save = async () => {
    if (!f.trackId) return toast('Vyber alebo nahraj reklamu.', 'err');
    if (!f.to) return toast('Vyber konečný dátum.', 'err');
    setBusy(true);
    try {
      await api(teaser ? `/api/teasers/${teaser.id}` : '/api/teasers', {
        method: teaser ? 'PUT' : 'POST',
        json: {
          stream, name: f.name.trim() || ad?.title, trackId: f.trackId, jingleId: f.jingleId || null, everyMin: f.everyMin, enabled: f.enabled,
          startsAt: f.from ? new Date(`${f.from}T00:00:00`).getTime() : null, endsAt: new Date(`${f.to}T23:59:59`).getTime(),
        },
      });
      toast('Teaser uložený.'); onSaved(); onClose();
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!teaser || !await confirmDialog({ title: `Zmazať teaser „${teaser.name}“?`, text: 'Súbor v knižnici ostane.', danger: true })) return;
    try { await api(`/api/teasers/${teaser.id}`, { method: 'DELETE' }); toast('Teaser zmazaný.'); onSaved(); onClose(); } catch (e) { toast((e as Error).message, 'err'); }
  };

  return (
    <Drawer width={460} onClose={onClose} title={teaser ? 'Upraviť teaser' : 'Nový teaser'} subtitle={`medzi skladbami na /${stream}.mp3`}
      footer={<>
        <button className="btn-primary py-1.5 text-xs" disabled={busy || up.busy} onClick={save}>{teaser ? 'Uložiť' : 'Vytvoriť'}</button>
        <button className="btn-ghost" onClick={onClose}>Zrušiť</button>
        <span className="flex-1" />
        {teaser && <button className="btn-ghost hover:text-red-400" onClick={remove}><FontAwesomeIcon icon={faTrash} /> Zmazať</button>}
      </>}>
      <DropZone onFiles={upload} label="Pusti sem reklamu" className="space-y-4">
        <Field label="Názov"><input className="field" value={f.name} maxLength={60} placeholder={ad?.title ?? 'napr. Vianočná party'} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Reklama">
          {f.trackId || options(['recording', 'jingle'], 0).length ? (
            <div className="flex items-center gap-2">
              {ad && <PlayButton track={ad} />}
              <Select value={f.trackId || null} placeholder="Vybrať z knižnice…" onChange={(v) => set({ trackId: v })} options={options(['recording', 'jingle'], f.trackId)} />
              <label className="btn flex-shrink-0"><FontAwesomeIcon icon={faUpload} /> Nahrať
                <input type="file" accept="audio/*" hidden onChange={(e) => { upload([...(e.target.files ?? [])]); e.target.value = ''; }} />
              </label>
            </div>
          ) : <DropTarget label="Pusti sem reklamu alebo klikni" onFiles={upload} />}
          {ad && <PreviewBar track={ad} />}
          <UploadProgress items={up.items} />
        </Field>
        <Field label="Jingle pred ňou"><Select value={f.jingleId} onChange={(v) => set({ jingleId: v })} options={[{ value: 0, label: '— žiadny —' }, ...options(['jingle'], f.jingleId)]} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Od (nepovinné)"><DateField value={f.from} clearable placeholder="hneď" onChange={(v) => set({ from: v })} /></Field>
          <Field label="Do (vrátane)"><DateField value={f.to} onChange={(v) => set({ to: v })} /></Field>
        </div>
        <Field label="Najviac raz za"><NumberField value={f.everyMin} min={10} max={1440} step={10} suffix="min" onChange={(v) => set({ everyMin: v })} /></Field>
        <Checkbox checked={f.enabled} onChange={(v) => set({ enabled: v })} label="Zapnutý" />
      </DropZone>
    </Drawer>
  );
}
