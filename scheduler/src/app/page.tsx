'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import {
  faGauge, faTowerBroadcast, faCalendarDays, faLayerGroup, faMusic, faHeadphones, faGear, faRightFromBracket, faBars, faXmark, faRobot, faClockRotateLeft,
} from '@fortawesome/free-solid-svg-icons';
import { api, login, tokens, type Me, type StreamInfo } from '@/ui/api';
import { NavContext, formatHash, parseHash, type Nav, type Route, type View } from '@/ui/nav';
import Overview from '@/ui/Overview';
import MountsView from '@/ui/MountsView';
import CalendarView from '@/ui/CalendarView';
import SegmentsView from '@/ui/SegmentsView';
import LibraryView from '@/ui/LibraryView';
import SettingsView from '@/ui/SettingsView';
import ListenersView from '@/ui/ListenersView';
import AgentsView from '@/ui/AgentsView';
import ReplayView from '@/ui/ReplayView';
import { DialogHost } from '@/ui/dialogs';

const AFTER: { view: View; label: string; icon: IconDefinition; admin?: boolean }[] = [
  { view: 'library', label: 'Knižnica', icon: faMusic },
  { view: 'replay', label: 'Záznamy', icon: faClockRotateLeft },
  { view: 'listeners', label: 'Poslucháči', icon: faHeadphones },
  { view: 'agents', label: 'Agenti (MCP)', icon: faRobot },
  { view: 'settings', label: 'Nastavenia', icon: faGear, admin: true },
];

export default function Page() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [streams, setStreams] = useState<StreamInfo[]>([]);
  const [route, setRoute] = useState<Route>({ view: 'overview' });
  const [drawer, setDrawer] = useState(false);

  const loadMe = useCallback(() => {
    if (!tokens.get()) return setMe(null);
    api<Me>('/api/me').then((m) => { setMe(m); setStreams(m.streams); }).catch(() => { tokens.clear(); setMe(null); });
  }, []);
  useEffect(loadMe, [loadMe]);

  // hash <-> route
  useEffect(() => {
    const sync = () => setRoute(parseHash(window.location.hash));
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  const nav: Nav | null = useMemo(() => me ? {
    me, route, streams,
    go: (r) => { window.location.hash = formatHash(r); setDrawer(false); window.scrollTo(0, 0); },
    reloadStreams: () => api<StreamInfo[]>('/api/streams').then(setStreams).catch(() => {}),
  } : null, [me, route, streams]);

  const logout = () => { tokens.clear(); setMe(null); };

  if (me === undefined) return null;
  if (!me) return <Login onDone={loadMe} />;
  if (!me.allowed) {
    return (
      <LoginFrame>
        <h2 className="text-3xl font-bold text-white">Bez prístupu</h2>
        <p className="text-sm text-gray-400 mt-3">
          {me.name}, tvoja rola ({me.roleName ?? 'žiadna'}) zatiaľ nemá prístup. Admin ju môže povoliť v Nastaveniach.
        </p>
        <button className="btn-primary w-full mt-4" onClick={logout}>Odhlásiť sa</button>
      </LoginFrame>
    );
  }

  // a per-mountpoint view needs a mountpoint; fall back to the main one
  const stream = route.stream && streams.some((s) => s.name === route.stream) ? route.stream : streams[0]?.name;
  const r: Route = route.view === 'calendar' || route.view === 'segments' ? { ...route, stream } : route;
  const item = (active: boolean) => `w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm transition ${active ? 'bg-gray-800 text-white' : 'text-gray-400 hover:bg-gray-800 hover:text-white'}`;
  const sub = (active: boolean) => `w-full flex items-center gap-2.5 pl-3 pr-2 py-1.5 rounded-md text-[13px] transition ${active ? 'text-white bg-gray-800/70' : 'text-gray-400 hover:text-white hover:bg-gray-800/50'}`;

  const rail = (
    <div className="flex flex-col h-full bg-gray-950 border-r border-gray-800">
      <div className="px-4 py-4 flex items-center justify-between md:justify-start">
        <span className="text-white font-bold text-sm tracking-wide">TLIS Kurátor</span>
        <button onClick={() => setDrawer(false)} className="md:hidden text-gray-400 hover:text-white p-1"><FontAwesomeIcon icon={faXmark} /></button>
      </div>
      <nav className="flex-1 px-2 space-y-1 overflow-y-auto">
        <button className={item(r.view === 'overview')} onClick={() => nav!.go({ view: 'overview' })}>
          <FontAwesomeIcon icon={faGauge} className="w-4" />Prehľad
        </button>
        <button className={item(r.view === 'mounts')} onClick={() => nav!.go({ view: 'mounts' })}>
          <FontAwesomeIcon icon={faTowerBroadcast} className="w-4" />Mountpointy
        </button>
        <div className="ml-5 pl-2 border-l border-gray-800 space-y-0.5">
          {streams.map((s) => {
            const open = (r.view === 'calendar' || r.view === 'segments') && r.stream === s.name;
            return (
              <div key={s.name}>
                <button className={`${sub(false)} ${open ? '!text-white' : ''}`} onClick={() => nav!.go({ view: 'calendar', stream: s.name })}>
                  <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${s.isMain ? 'bg-red-500' : 'bg-gray-500'}`} />
                  <span className="truncate">/{s.name}.mp3</span>
                </button>
                {open && (
                  <div className="ml-4 space-y-0.5 mb-1">
                    <button className={sub(r.view === 'calendar')} onClick={() => nav!.go({ view: 'calendar', stream: s.name })}>
                      <FontAwesomeIcon icon={faCalendarDays} className="w-3 text-[11px]" />Kalendár
                    </button>
                    <button className={sub(r.view === 'segments')} onClick={() => nav!.go({ view: 'segments', stream: s.name })}>
                      <FontAwesomeIcon icon={faLayerGroup} className="w-3 text-[11px]" />Segmenty
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {AFTER.filter((n) => !n.admin || me.admin).map((n) => (
          <button key={n.view} className={item(r.view === n.view)} onClick={() => nav!.go({ view: n.view })}>
            <FontAwesomeIcon icon={n.icon} className="w-4" />{n.label}
          </button>
        ))}
      </nav>
      <div className="px-4 py-3 border-t border-gray-800 flex items-center justify-between gap-2">
        <span className="text-xs text-gray-400 truncate">{me.name}</span>
        <button onClick={logout} title="Odhlásiť sa" className="text-gray-400 hover:text-red-400 transition p-1 flex-shrink-0"><FontAwesomeIcon icon={faRightFromBracket} /></button>
      </div>
    </div>
  );

  return (
    <NavContext.Provider value={nav ? { ...nav, route: r } : null}>
      <DialogHost />
      <button onClick={() => setDrawer(true)} className="md:hidden fixed top-3 left-3 z-30 bg-gray-800 text-white p-2 rounded-md shadow-lg">
        <FontAwesomeIcon icon={faBars} />
      </button>
      <aside className="hidden md:flex md:flex-col md:w-56 lg:w-64 fixed inset-y-0 left-0 z-30">{rail}</aside>
      {drawer && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setDrawer(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 z-50">{rail}</aside>
        </div>
      )}
      <main className="md:pl-56 lg:pl-64 min-h-screen bg-gray-900">
        <div className="px-4 md:px-6 pb-6 pt-14 md:pt-0">
          <div className="max-w-7xl mx-auto">
            {r.view === 'overview' && <Overview />}
            {r.view === 'mounts' && <MountsView />}
            {r.view === 'calendar' && stream && <CalendarView key={stream} />}
            {r.view === 'segments' && stream && <SegmentsView key={stream} />}
            {r.view === 'library' && <LibraryView me={me} />}
            {r.view === 'replay' && <ReplayView />}
            {r.view === 'listeners' && <ListenersView me={me} />}
            {r.view === 'agents' && <AgentsView me={me} />}
            {r.view === 'settings' && me.admin && <SettingsView />}
          </div>
        </div>
      </main>
    </NavContext.Provider>
  );
}

/** Same layout as tlis.sk/dashboard/login: dark left panel with the logo tile, the rest empty. */
function LoginFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex bg-gray-900">
      <div className="max-w-md md:min-w-[400px] w-full flex flex-col justify-center p-8 md:px-20 bg-[#0D1117] rounded-lg shadow-xl">
        <div className="flex gap-3 items-center mb-auto">
          <div className="bg-[#96120F] p-1 rounded-lg">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/03_TLIS_logo2020_white_no-bkg.svg" alt="Logo" className="mx-auto h-10 w-auto" />
          </div>
          <div className="flex flex-col">
            <span className="text-white font-bold">Tlis Kurátor</span>
            <span className="text-xs text-gray-400">Aplikácia</span>
          </div>
        </div>
        <div className="!mb-auto">{children}</div>
      </div>
    </div>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <LoginFrame>
      <h2 className="text-3xl font-bold text-white">Prihlásiť sa</h2>
      <form className="space-y-4 !mt-4" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr('');
        try { await login(email, password); onDone(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
      }}>
        <div className="rounded-md shadow-sm space-y-4">
          <input className="field w-full" type="email" placeholder="Emailová adresa" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required disabled={busy} />
          <input className="field w-full" type="password" placeholder="Heslo" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required disabled={busy} />
        </div>
        {err && <div className="rounded-md bg-red-900/50 p-4"><p className="text-sm text-red-200">{err}</p></div>}
        <button type="submit" disabled={busy} className="btn-primary w-full">{busy ? 'Prihlasujem…' : 'Prihlásiť sa'}</button>
      </form>
    </LoginFrame>
  );
}
