'use client';
// Our own confirm / prompt popups and toasts instead of the browser's alert(), confirm() and prompt().
//   if (await confirmDialog({ title: 'Zmazať?', danger: true })) …
//   const name = await promptDialog({ title: 'Nový priečinok', label: 'Názov' });   // null = cancelled
//   toast('Uložené.');  toast(err.message, 'err');
import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCircleCheck, faTriangleExclamation } from '@fortawesome/free-solid-svg-icons';

interface Ask {
  kind: 'confirm' | 'prompt'; title: string; text?: React.ReactNode; confirmLabel?: string; danger?: boolean;
  label?: string; value?: string; placeholder?: string; done: (v: string | boolean | null) => void;
}
interface Toast { id: number; text: string; kind: 'ok' | 'err' }
let state: { asks: Ask[]; toasts: Toast[] } = { asks: [], toasts: [] };
const subs = new Set<() => void>();
const set = (s: Partial<typeof state>) => { state = { ...state, ...s }; subs.forEach((f) => f()); };
let seq = 0;

export function confirmDialog(o: { title: string; text?: React.ReactNode; confirmLabel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((res) => set({ asks: [...state.asks, { kind: 'confirm', ...o, done: (v) => res(v === true) }] }));
}
export function promptDialog(o: { title: string; text?: React.ReactNode; label?: string; value?: string; placeholder?: string; confirmLabel?: string }): Promise<string | null> {
  return new Promise((res) => set({ asks: [...state.asks, { kind: 'prompt', ...o, done: (v) => res(typeof v === 'string' ? v : null) }] }));
}
export function toast(text: string, kind: Toast['kind'] = 'ok') {
  const id = ++seq;
  set({ toasts: [...state.toasts, { id, text, kind }] });
  setTimeout(() => set({ toasts: state.toasts.filter((t) => t.id !== id) }), kind === 'err' ? 6000 : 2500);
}

/** Mounted once at the top of the app. */
export function DialogHost() {
  const s = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state, () => state);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  const ask = s.asks[0];
  return createPortal(
    <>
      {ask && <Dialog key={s.asks.length} ask={ask} close={(v) => { ask.done(v); set({ asks: state.asks.slice(1) }); }} />}
      <div className="fixed bottom-4 right-4 z-[90] flex flex-col items-end gap-2 pointer-events-none">
        {s.toasts.map((t) => (
          <div key={t.id} className={`pop-in flex items-center gap-2.5 max-w-sm px-3.5 py-2.5 rounded-lg shadow-2xl text-sm border ${t.kind === 'err' ? 'bg-red-950 border-red-800 text-red-100' : 'bg-gray-700 border-gray-600 text-white'}`}>
            <FontAwesomeIcon icon={t.kind === 'err' ? faTriangleExclamation : faCircleCheck} className={t.kind === 'err' ? 'text-red-400' : 'text-green-400'} />
            {t.text}
          </div>
        ))}
      </div>
    </>,
    document.body,
  );
}

function Dialog({ ask, close }: { ask: Ask; close: (v: string | boolean | null) => void }) {
  const [v, setV] = useState(ask.value ?? '');
  const ok = () => close(ask.kind === 'prompt' ? v : true);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      if (e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); ok(); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 fade-in" onClick={() => close(null)} />
      <div role="dialog" aria-modal className="relative w-full max-w-sm bg-gray-800 border border-gray-700 rounded-xl shadow-2xl p-5 pop-in">
        <h2 className="text-sm font-semibold text-white">{ask.title}</h2>
        {ask.text && <div className="text-xs text-gray-400 mt-1.5 leading-relaxed">{ask.text}</div>}
        {ask.kind === 'prompt' && (
          <div className="mt-3">
            {ask.label && <div className="text-xs text-gray-400 mb-1">{ask.label}</div>}
            <input autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder={ask.placeholder} onFocus={(e) => e.target.select()} className="field w-full" />
          </div>
        )}
        <div className="flex justify-end gap-2 mt-5">
          <button type="button" className="btn" onClick={() => close(null)}>Zrušiť</button>
          <button type="button" autoFocus={ask.kind === 'confirm'} onClick={ok} disabled={ask.kind === 'prompt' && !v.trim()}
            className={ask.danger ? 'btn bg-red-600 text-white hover:bg-red-700' : 'btn bg-gray-200 text-gray-900 hover:bg-white'}>{ask.confirmLabel ?? (ask.danger ? 'Zmazať' : 'OK')}</button>
        </div>
      </div>
    </div>
  );
}
