'use client';
// Strih: the clip editor. It is its own container served at /editor (same address, so it reads this app's login);
// here it fills the screen in a frame, opened either empty (#/editor), on a project (#/editor?project=7) or on a part
// of an episode picked in Prepisovňa (#/editor?episode=396&from=61000&to=95000).
import { useEffect, useState } from 'react';
import { api } from './api';
import { formatHash, useNav } from './nav';

export default function EditorView() {
  const nav = useNav();
  // fixed for the life of the screen: the frame keeps its own state, the address above only follows it
  const [src] = useState(() => `/editor?${new URLSearchParams({ ...(nav.route.params ?? {}), embed: '1' })}`);

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const d = e.data as { type?: string; project?: number | null } | null;
      // the frame got a 401: this page refreshes the login (one place, so two refreshes never race), the frame reads it
      if (d?.type === 'tlis-editor-refresh') {
        api('/api/me').then(() => true, () => false)
          .then((ok) => (e.source as Window | null)?.postMessage({ type: 'tlis-editor-refreshed', ok }, window.location.origin));
      }
      // which project is open, so a reload or a copied link lands on it again
      if (d?.type === 'tlis-editor-route') {
        window.history.replaceState(null, '', formatHash({ view: 'editor', params: d.project ? { project: String(d.project) } : {} }));
      }
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);

  return <iframe src={src} title="Strih" allow="autoplay; fullscreen" className="block w-full border-0 h-[calc(100vh-3rem)] md:h-screen" />;
}
