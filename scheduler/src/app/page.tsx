'use client';
import { useCallback, useEffect, useState } from 'react';
import { api, login, tokens, type Me } from '@/ui/api';
import Overview from '@/ui/Overview';
import CalendarView from '@/ui/CalendarView';
import SegmentsView from '@/ui/SegmentsView';
import LibraryView from '@/ui/LibraryView';
import SettingsView from '@/ui/SettingsView';
import ListenersView from '@/ui/ListenersView';

type Tab = 'overview' | 'calendar' | 'segments' | 'library' | 'listeners' | 'settings';
const NAV: { id: Tab; label: string; ico: string; admin?: boolean }[] = [
  { id: 'overview', label: 'Prehľad', ico: '◉' },
  { id: 'calendar', label: 'Kalendár', ico: '▦' },
  { id: 'segments', label: 'Segmenty', ico: '♫' },
  { id: 'library', label: 'Knižnica', ico: '▤' },
  { id: 'listeners', label: 'Poslucháči', ico: '◔' },
  { id: 'settings', label: 'Nastavenia', ico: '⚙', admin: true },
];

export default function Page() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('overview');

  const loadMe = useCallback(() => {
    if (!tokens.get()) return setMe(null);
    api<Me>('/api/me').then(setMe).catch(() => { tokens.clear(); setMe(null); });
  }, []);
  useEffect(loadMe, [loadMe]);

  if (me === undefined) return null;
  if (!me) return <Login onDone={loadMe} />;
  if (!me.allowed) {
    return (
      <div className="login"><div className="card">
        <h1>Bez prístupu</h1>
        <p className="sub">Ahoj {me.name}, tvoja rola ({me.roleName ?? 'žiadna'}) zatiaľ nemá prístup. Admin ju môže povoliť v Nastaveniach.</p>
        <button className="btn" onClick={() => { tokens.clear(); setMe(null); }}>Odhlásiť</button>
      </div></div>
    );
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-dot" />TLIS Kurátor</div>
        <nav className="nav">
          {NAV.filter((n) => !n.admin || me.admin).map((n) => (
            <button key={n.id} className={tab === n.id ? 'active' : ''} onClick={() => setTab(n.id)}>
              <span className="ico">{n.ico}</span>{n.label}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <b>{me.name}</b>{me.admin ? 'admin' : me.roleName}
          <div style={{ marginTop: 8 }}><button className="btn ghost small" onClick={() => { tokens.clear(); setMe(null); }}>Odhlásiť</button></div>
        </div>
      </aside>
      <main className="main">
        {tab === 'overview' && <Overview />}
        {tab === 'calendar' && <CalendarView streams={me.streams} />}
        {tab === 'segments' && <SegmentsView me={me} />}
        {tab === 'library' && <LibraryView me={me} />}
        {tab === 'listeners' && <ListenersView me={me} />}
        {tab === 'settings' && me.admin && <SettingsView />}
      </main>
    </div>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="login"><div className="card">
      <div className="brand" style={{ padding: 0, marginBottom: 6 }}><span className="brand-dot" />TLIS Kurátor</div>
      <p className="sub">Prihlás sa účtom z TLIS CMS.</p>
      <form onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr('');
        try { await login(email, password); onDone(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
      }}>
        <input className="input" type="email" placeholder="E-mail" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
        <input className="input" type="password" placeholder="Heslo" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        {err && <div className="err">{err}</div>}
        <button className="btn primary" disabled={busy}>{busy ? 'Prihlasujem…' : 'Prihlásiť'}</button>
      </form>
    </div></div>
  );
}
