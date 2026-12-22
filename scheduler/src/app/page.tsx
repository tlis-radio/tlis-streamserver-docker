'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBullhorn, faCalendarDays, faLayerGroup, faRightFromBracket, faBars, faXmark } from '@fortawesome/free-solid-svg-icons';
import { api, login, tokens, type Me, type StreamInfo } from '@/ui/api';
import { NavContext, ROLES, VIEWS, formatHash, initialRole, isStreamView, menuOf, otherViews, parseHash, roleOf, saveRole, type Nav, type Role, type Route, type View } from '@/ui/nav';
import { NavIcon, cx } from '@/ui/kit';
import { setCmsUrl } from '@/ui/cms/client';
import StudioView from '@/ui/StudioView';
import MountsView from '@/ui/MountsView';
import CalendarView from '@/ui/CalendarView';
import SegmentsView from '@/ui/SegmentsView';
import TeasersView from '@/ui/TeasersView';
import LibraryView from '@/ui/LibraryView';
import SettingsView from '@/ui/SettingsView';
import ListenersView from '@/ui/ListenersView';
import AgentsView from '@/ui/AgentsView';
import ReplayView from '@/ui/ReplayView';
import DiagView from '@/ui/DiagView';
import MyView from '@/ui/cms/MyView';
import StatsView from '@/ui/cms/StatsView';
import { ShowsView, ShowView } from '@/ui/cms/ShowsView';
import EpisodeView from '@/ui/cms/EpisodeView';
import AudienceView from '@/ui/cms/AudienceView';
import SharesView from '@/ui/cms/SharesView';
import WebStatsView from '@/ui/WebStatsView';
import WebStreamView from '@/ui/cms/WebStreamView';
import TranscriptsView from '@/ui/TranscriptsView';
import { TranscriptPage } from '@/ui/TranscriptPanel';
import EditorView from '@/ui/EditorView';
import { DialogHost } from '@/ui/dialogs';
import { DuplicateHost } from '@/ui/duplicates';

export default function Page() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [streams, setStreams] = useState<StreamInfo[]>([]);
  const [role, setRole] = useState<Role>('moderator');
  const [hash, setHash] = useState('');
  const [drawer, setDrawer] = useState(false);

  const loadMe = useCallback(() => {
    if (!tokens.get()) return setMe(null);
    api<Me>('/api/me').then((m) => { setCmsUrl(m.cmsUrl); setRole(initialRole(m)); setMe(m); setStreams(m.streams); }).catch(() => { tokens.clear(); setMe(null); });
  }, []);
  useEffect(loadMe, [loadMe]);

  // hash <-> route
  useEffect(() => {
    const sync = () => setHash(window.location.hash);
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const route = useMemo(() => parseHash(hash, roleOf(role).views[0]), [hash, role]);

  const nav: Nav | null = useMemo(() => me ? {
    me, route, streams, role,
    go: (r) => { window.location.hash = formatHash(r); setDrawer(false); window.scrollTo(0, 0); },
    reloadStreams: () => api<StreamInfo[]>('/api/streams').then(setStreams).catch(() => {}),
  } : null, [me, route, streams, role]);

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
  const r: Route = isStreamView(route.view) ? { ...route, stream } : route;
  const here = menuOf(r.view);
  const pickRole = (id: Role) => { setRole(id); saveRole(id); nav!.go({ view: roleOf(id).views[0] }); };
  const sub = (active: boolean) => `w-full flex items-center gap-2 pl-2.5 pr-2 py-1 rounded-md text-xs transition ${active ? 'text-white bg-gray-800/70' : 'text-gray-400 hover:text-white hover:bg-gray-800/50'}`;

  const entry = (v: View) => {
    const meta = VIEWS[v];
    if (!meta || (meta.admin && !me.admin)) return null;
    return (
      <div key={v}>
        <button className={here === v ? 'nav-item-on' : 'nav-item'} onClick={() => nav!.go({ view: v })}>
          <NavIcon icon={meta.icon} /><span className="truncate">{meta.label}</span>
        </button>
        {v === 'mounts' && (
          <div className="ml-[18px] pl-2 border-l border-gray-800 space-y-0.5 my-0.5">
            {streams.map((s) => {
              const open = isStreamView(r.view) && r.stream === s.name;
              return (
                <div key={s.name}>
                  <button className={`${sub(false)} ${open ? '!text-white' : ''}`} onClick={() => nav!.go({ view: 'calendar', stream: s.name })}>
                    <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${s.isMain ? 'bg-red-500' : 'bg-gray-500'}`} />
                    <span className="truncate">/{s.name}.mp3</span>
                  </button>
                  {open && (
                    <div className="ml-3.5 space-y-0.5 mb-1">
                      <button className={sub(r.view === 'calendar')} onClick={() => nav!.go({ view: 'calendar', stream: s.name })}>
                        <FontAwesomeIcon icon={faCalendarDays} className="w-3 text-[11px]" />Kalendár
                      </button>
                      <button className={sub(r.view === 'segments')} onClick={() => nav!.go({ view: 'segments', stream: s.name })}>
                        <FontAwesomeIcon icon={faLayerGroup} className="w-3 text-[11px]" />Bloky
                      </button>
                      <button className={sub(r.view === 'teasers')} onClick={() => nav!.go({ view: 'teasers', stream: s.name })}>
                        <FontAwesomeIcon icon={faBullhorn} className="w-3 text-[11px]" />Teasery
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const cur = roleOf(role);
  const rail = (
    <div className="flex flex-col h-full bg-gray-950 border-r border-gray-800">
      <div className="px-3 h-[45px] flex items-center justify-between flex-shrink-0">
        <span className="text-white font-bold text-sm tracking-wide">TLIS Kurátor</span>
        <button onClick={() => setDrawer(false)} className="md:hidden text-gray-400 hover:text-white p-1"><FontAwesomeIcon icon={faXmark} /></button>
      </div>

      {/* what am I doing right now: picks the landing screen and what comes first below, hides nothing */}
      <div className="px-2 pb-2 border-b border-gray-800">
        <div className="grid grid-cols-5 gap-0.5 p-0.5 bg-gray-900 rounded-lg">
          {ROLES.map((x) => (
            <button key={x.id} title={`${x.label}: ${x.hint}`} onClick={() => pickRole(x.id)}
              className={cx('h-8 rounded-md text-[13px] transition', x.id === role ? 'bg-tlis text-white shadow' : 'text-gray-500 hover:text-white hover:bg-gray-800')}>
              <FontAwesomeIcon icon={x.icon} />
            </button>
          ))}
        </div>
        <div className="px-1 pt-1.5 leading-tight">
          <div className="text-xs font-semibold text-white">{cur.label}</div>
          <div className="text-[11px] text-gray-500">{cur.hint}</div>
        </div>
      </div>

      <nav className="flex-1 px-2 pb-2 space-y-0.5 overflow-y-auto">
        <div className="nav-head">{cur.label}</div>
        {cur.views.map(entry)}
        <div className="nav-head">Ostatné</div>
        {otherViews(role).map(entry)}
      </nav>
      <div className="px-3 py-2 border-t border-gray-800 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs text-gray-300 truncate">{me.name}</div>
          {me.roleName && <div className="text-[11px] text-gray-600 truncate">{me.roleName}</div>}
        </div>
        <button onClick={logout} title="Odhlásiť sa" className="text-gray-400 hover:text-red-400 transition p-1 flex-shrink-0"><FontAwesomeIcon icon={faRightFromBracket} /></button>
      </div>
    </div>
  );

  return (
    <NavContext.Provider value={nav ? { ...nav, route: r } : null}>
      <DialogHost />
      <DuplicateHost />
      <button onClick={() => setDrawer(true)} className="md:hidden fixed top-2 left-2 z-30 bg-gray-800 text-white p-2 rounded-md shadow-lg">
        <FontAwesomeIcon icon={faBars} />
      </button>
      <aside className="hidden md:flex md:flex-col md:w-52 lg:w-56 fixed inset-y-0 left-0 z-30">{rail}</aside>
      {drawer && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setDrawer(false)} />
          <aside className="absolute inset-y-0 left-0 w-60 z-50">{rail}</aside>
        </div>
      )}
      <main className="md:pl-52 lg:pl-56 min-h-screen bg-gray-900">
        <div className="page">
          {r.view === 'my' && <MyView />}
          {r.view === 'stats' && <StatsView />}
          {r.view === 'shows' && <ShowsView />}
          {r.view === 'show' && <ShowView key={r.slug} slug={r.slug!} />}
          {r.view === 'episode' && <EpisodeView key={r.id} slug={r.slug!} episodeId={Number(r.id)} />}
          {r.view === 'audience' && <AudienceView />}
          {r.view === 'shares' && <SharesView />}
          {r.view === 'visits' && <WebStatsView />}
          {r.view === 'webstream' && <WebStreamView />}
          {r.view === 'studio' && <StudioView />}
          {r.view === 'mounts' && <MountsView />}
          {r.view === 'calendar' && stream && <CalendarView key={stream} />}
          {r.view === 'segments' && stream && <SegmentsView key={stream} />}
          {r.view === 'teasers' && stream && <TeasersView key={stream} />}
          {r.view === 'library' && <LibraryView me={me} />}
          {r.view === 'replay' && <ReplayView />}
          {r.view === 'listeners' && <ListenersView me={me} />}
          {r.view === 'diag' && <DiagView />}
          {r.view === 'agents' && <AgentsView me={me} />}
          {r.view === 'transcripts' && <TranscriptsView />}
          {r.view === 'transcript' && r.id && <TranscriptPage key={r.id} episodeId={r.id} atMs={r.params?.t ? Number(r.params.t) : undefined} />}
          {r.view === 'editor' && <EditorView />}
          {r.view === 'settings' && me.admin && <SettingsView />}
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
      <p className="text-sm text-gray-400 mt-4">Ak si zabudol login, napíš Žltému.</p>
    </LoginFrame>
  );
}
