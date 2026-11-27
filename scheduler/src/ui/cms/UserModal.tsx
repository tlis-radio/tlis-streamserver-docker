'use client';
// One listener (an anonymous session id from the website): everything they listened to, newest first.
import { useCallback, useEffect, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck, faCopy } from '@fortawesome/free-solid-svg-icons';
import { Badge, Cover, Empty, Meter, Modal } from '../kit';
import { thumb } from './client';
import { day, hms, service } from './data';
import { estimateEpisodeDurationSeconds } from './metrics';
import type { BaseListeningSession, Episode } from './types';

type Item = BaseListeningSession & { episode: Episode | null; listened: number; progress: number; length: number; loaded: boolean };

export default function UserModal({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(true);
  const [firstSeen, setFirstSeen] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const page = useRef(1);
  const episodes = useRef(new Map<string, { episode: Episode | null; length: number }>());
  const sentinel = useRef<HTMLDivElement>(null);

  const load = useCallback(async (n: number) => {
    setLoading(true);
    const { sessions, hasMore } = await service.getUserHistory(sessionId, n, 20);
    // rows a tracking race split in two are merged, so the completion matches the episode page
    const fresh: Item[] = service.mergeDuplicateSessions(sessions as (BaseListeningSession & { segments: number[] })[]).map((s) => ({ ...s, episode: null, listened: 0, progress: 0, length: 0, loaded: false }));
    setItems((prev) => (n === 1 ? fresh : [...prev, ...fresh]));
    setMore(hasMore);
    setLoading(false);
    // fill in the episodes one by one (most are repeats and come from the cache)
    for (const s of fresh) {
      const id = String(s.episode_id || s.asset_id || '');
      let ep = episodes.current.get(id);
      if (!ep) {
        const episode = id ? await service.getEpisodeById(parseInt(id)).catch(() => null) : null;
        ep = { episode, length: estimateEpisodeDurationSeconds(episode) || 3600 };
        episodes.current.set(id, ep);
      }
      const { duration, progress } = service.calculateListeningDuration(s.segments || [], ep.length);
      const done = { episode: ep.episode, length: ep.length, listened: duration, progress, loaded: true };
      setItems((prev) => prev.map((x) => (x.id === s.id && x.type === s.type ? { ...x, ...done } : x)));
    }
  }, [sessionId]);

  useEffect(() => { page.current = 1; load(1); service.getUserFirstSeen(sessionId).then(setFirstSeen); }, [sessionId, load]);
  useEffect(() => {
    const o = new IntersectionObserver((e) => { if (e[0].isIntersecting && more && !loading) load(++page.current); }, { threshold: 1 });
    if (sentinel.current) o.observe(sentinel.current);
    return () => o.disconnect();
  }, [more, loading, load]);

  const copy = () => navigator.clipboard.writeText(sessionId).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });

  return (
    <Modal onClose={onClose} title={firstSeen ? `Poslucháč od ${new Date(firstSeen).toLocaleDateString('sk-SK', { year: 'numeric', month: 'long', day: 'numeric' })}` : 'Poslucháč'}
      subtitle={<button onClick={copy} title="Kopírovať ID" className="font-mono text-[11px] text-gray-500 hover:text-gray-300"><FontAwesomeIcon icon={copied ? faCheck : faCopy} className="mr-1.5" />{sessionId}</button>}>
      {loading && !items.length ? <Empty>Načítavam…</Empty> : !items.length ? <Empty>Žiadne počúvania.</Empty> : (
        <div className="space-y-1.5">
          {items.map((s, i) => (
            <div key={`${s.id}-${s.type}-${i}`} className="row-static !items-start">
              <Cover src={thumb(s.episode?.Cover)} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-white truncate">{s.loaded ? s.episode?.Title ?? 'Neznáma epizóda' : '…'}</span>
                  <span className="ml-auto flex-shrink-0"><Badge tone={s.type === 'live' ? 'red' : 'yellow'}>{s.type === 'live' ? 'naživo' : 'archív'}</Badge></span>
                </div>
                <div className="text-xs text-gray-400 mb-1.5 tabular-nums">
                  {day(s.date_created)}{s.loaded && <> · počúval {hms(s.listened)} z {hms(s.length)} · <span className="text-white font-semibold">{s.progress.toFixed(0)} %</span></>}
                </div>
                <Meter pct={s.progress} tone={s.type === 'live' ? 'red' : 'yellow'} />
              </div>
            </div>
          ))}
          {more && <div ref={sentinel} className="text-center py-3 text-gray-500 text-xs">Načítavam ďalšie…</div>}
        </div>
      )}
    </Modal>
  );
}
