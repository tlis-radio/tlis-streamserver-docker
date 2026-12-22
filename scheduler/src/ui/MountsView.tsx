'use client';
import { useEffect, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBullhorn, faCalendarDays, faLayerGroup, faPlus, faTrash, faCopy, faCheck } from '@fortawesome/free-solid-svg-icons';
import { api, clock, type Occurrence, type Segment, type StreamInfo } from './api';
import { confirmDialog } from './dialogs';
import { FilterBar } from './kit';
import { useLive } from './live';
import { useNav } from './nav';

interface Status {
  mounts: { mount: string; listeners: number; title: string | null }[];
  onAir: { stream: string; rule: Occurrence | null; split: { segmentId: number | null; pct: number }[] }[];
}

/** Every mountpoint with what's on air, its listeners and links into its calendar and segments. */
export default function MountsView() {
  const nav = useNav();
  const [status, setStatus] = useState<Status | null>(null);
  const [segs, setSegs] = useState<Segment[]>([]);
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState('');

  const loadSegs = () => { api<Segment[]>('/api/segments').then(setSegs).catch(() => {}); };
  useLive(['segments', 'calendar'], () => { loadSegs(); nav.reloadStreams(); });
  useEffect(() => {
    const load = () => api<Status>('/api/status').then(setStatus).catch(() => {});
    load(); loadSegs();
    const id = setInterval(load, 15_000);
    return () => clearInterval(id);
  }, []);

  const segName = (id: number) => segs.find((s) => s.id === id)?.name ?? '?';
  const remove = async (s: StreamInfo) => {
    if (!await confirmDialog({ title: `Zmazať /${s.name}.mp3?`, text: 'Zmažú sa aj jeho pravidlá a Default. Bloky a skladby ostanú.', danger: true })) return;
    try { await api(`/api/streams/${s.name}`, { method: 'DELETE' }); await nav.reloadStreams(); } catch (e) { setErr((e as Error).message); }
  };

  return (
    <>
      <FilterBar crumbs={[{ label: 'Mountpointy' }]}>
        {nav.me.manageAll && <button className="btn-primary py-1.5 text-xs" onClick={() => setAdding(!adding)}><FontAwesomeIcon icon={faPlus} /> Nový mountpoint</button>}
      </FilterBar>
      {err && <div className="bg-red-900/50 px-3 py-2 text-sm text-red-200 border-b border-gray-700">{err}</div>}
      {adding && <NewStream onDone={async (name) => { setAdding(false); await nav.reloadStreams(); nav.go({ view: 'calendar', stream: name }); }} onError={setErr} />}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {nav.streams.map((s) => {
          const mount = status?.mounts.find((m) => m.mount === `/${s.name}.mp3`);
          const air = status?.onAir.find((o) => o.stream === s.name);
          const on = air?.rule;
          const shared = (air?.split.length ?? 0) > 1 ? air!.split.map((p) => `${segName(p.segmentId ?? s.defaultSegmentId)} ${p.pct} %`).join(' + ') : null;
          const listeners = mount?.listeners ?? 0;
          return (
            <div key={s.name} className="card">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${mount ? 'bg-green-500' : 'bg-gray-500'}`} title={mount ? 'vysiela' : 'nevysiela'} />
                    <h2 className="text-sm font-semibold text-white truncate">{s.title}</h2>
                    {s.isMain && <span className="badge">hlavný · štúdio</span>}
                  </div>
                  <StreamUrl name={s.name} />
                </div>
                <div className="text-right flex-shrink-0">
                  <div className="text-lg font-bold text-blue-400">{status ? listeners : '…'}</div>
                  <div className="text-[11px] text-gray-400">poslucháčov</div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 mb-3">
                <div className="bg-gray-700 rounded-lg p-2.5 min-w-0">
                  <div className="text-[11px] text-gray-400 mb-0.5">Na vysielaní</div>
                  <div className="text-sm font-semibold text-red-400 truncate" title={shared ?? undefined}>{shared ?? segName(on ? on.segmentId : s.defaultSegmentId)}</div>
                  <div className="text-[11px] text-gray-500 truncate">{on ? `${on.ruleName} · do ${clock(on.end)} · P${on.priority}` : 'Default'}</div>
                </div>
                <div className="bg-gray-700 rounded-lg p-2.5 min-w-0">
                  <div className="text-[11px] text-gray-400 mb-0.5">Práve hrá</div>
                  <div className="text-sm font-semibold text-white truncate">{mount?.title ?? '—'}</div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button className="btn" onClick={() => nav.go({ view: 'calendar', stream: s.name })}><FontAwesomeIcon icon={faCalendarDays} /> Kalendár</button>
                <button className="btn" onClick={() => nav.go({ view: 'segments', stream: s.name })}><FontAwesomeIcon icon={faLayerGroup} /> Bloky</button>
                <button className="btn" onClick={() => nav.go({ view: 'teasers', stream: s.name })}><FontAwesomeIcon icon={faBullhorn} /> Teasery</button>
                <span className="text-[11px] text-gray-500 ml-1">{s.roleIds.length ? `plánujú ${s.roleIds.length} ${s.roleIds.length === 1 ? 'rola' : 'roly'}` : 'plánuje každý'}{!s.canProgram && ' · ty nie'}</span>
                <span className="flex-1" />
                {nav.me.manageAll && !s.isMain && <button className="btn-ghost hover:text-red-400" onClick={() => remove(s)}><FontAwesomeIcon icon={faTrash} /> Zmazať</button>}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function StreamUrl({ name }: { name: string }) {
  const [done, setDone] = useState(false);
  const url = typeof window === 'undefined' ? `/stream/${name}.mp3` : `${window.location.origin}/stream/${name}.mp3`;
  return (
    <button className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-white font-mono mt-1 max-w-full" title="Kopírovať adresu streamu"
      onClick={() => { navigator.clipboard.writeText(url); setDone(true); setTimeout(() => setDone(false), 1500); }}>
      <span className="truncate">{url}</span><FontAwesomeIcon icon={done ? faCheck : faCopy} className="flex-shrink-0" />
    </button>
  );
}

/** New mountpoint: name becomes /stream/<name>.mp3; it starts with its own empty Default segment. */
function NewStream({ onDone, onError }: { onDone: (name: string) => void; onError: (m: string) => void }) {
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  return (
    <form className="card mb-3 flex flex-wrap items-end gap-3" onSubmit={async (e) => {
      e.preventDefault();
      try { const s = await api<StreamInfo>('/api/streams', { method: 'POST', json: { name, title } }); onDone(s.name); } catch (x) { onError((x as Error).message); }
    }}>
      <div className="w-full">
        <h2 className="card-title">Nový mountpoint</h2>
        <div className="text-gray-400 text-xs">Vlastný kalendár a vlastný Default. Liquidsoap ho spustí do pol minúty.</div>
      </div>
      <label className="label">Adresa
        <div className="flex items-center gap-1 text-sm text-gray-400">/stream/<input className="field w-36" placeholder="chill" value={name} onChange={(e) => setName(e.target.value.toLowerCase())} required />.mp3</div>
      </label>
      <label className="label">Názov<input className="field w-48" placeholder="Chill rádio" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <button className="btn-primary py-1.5 text-xs">Vytvoriť</button>
    </form>
  );
}
