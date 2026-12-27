import { useEffect } from 'react';
import { Activity as ActivityIcon, Home as HomeIcon, LayoutGrid, Settings as SettingsIcon, Sparkles } from 'lucide-react';
import { DeviceSheetHost } from './components/devices';
import { ConfirmHost, Empty, Toasts } from './components/ui';
import { Activity } from './pages/Activity';
import { Join, Login, Setup } from './pages/Auth';
import { FamilySettings } from './pages/Family';
import { Home } from './pages/Home';
import { DeviceSettings, RoomSettings } from './pages/Manage';
import { RoomPage, Rooms } from './pages/Rooms';
import { Routines } from './pages/Routines';
import { AppearanceSettings, ConnectionSettings, HomeScreenSettings, InstallSettings, Settings, YouSettings } from './pages/Settings';
import { linkProps, navigate, usePath } from './router';
import { useStore } from './store';

function Screen({ path }: { path: string }) {
  const perms = useStore((s) => s.me!.perms);
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);

  if (parts.length === 0) return <Home />;
  if (parts[0] === 'rooms') return parts[1] ? <RoomPage id={parts[1]} /> : <Rooms />;
  if (parts[0] === 'routines') return <Routines />;
  if (parts[0] === 'activity' && perms.viewActivity) return <Activity />;
  if (parts[0] === 'settings') {
    const adminPages: Record<string, React.ReactNode> = {
      family: <FamilySettings />, devices: <DeviceSettings />, rooms: <RoomSettings />, connection: <ConnectionSettings />,
    };
    const pages: Record<string, React.ReactNode> = {
      you: <YouSettings />, appearance: <AppearanceSettings />, 'home-screen': <HomeScreenSettings />, install: <InstallSettings />,
    };
    if (!parts[1]) return <Settings />;
    if (pages[parts[1]]) return pages[parts[1]];
    if (perms.admin && adminPages[parts[1]]) return adminPages[parts[1]];
  }
  return (
    <div className="page">
      <Empty icon="home" title="Page not found"><a {...linkProps('/')}>Back to home</a></Empty>
    </div>
  );
}

function Shell() {
  const path = usePath();
  const household = useStore((s) => s.home!.household);
  const canSeeActivity = useStore((s) => s.me!.perms.viewActivity);
  const live = useStore((s) => s.live);
  const tabs = [
    { to: '/', label: 'Home', icon: HomeIcon, on: path === '/' },
    { to: '/rooms', label: 'Rooms', icon: LayoutGrid, on: path.startsWith('/rooms') },
    { to: '/routines', label: 'Routines', icon: Sparkles, on: path.startsWith('/routines') },
    ...(canSeeActivity ? [{ to: '/activity', label: 'Activity', icon: ActivityIcon, on: path.startsWith('/activity') }] : []),
    { to: '/settings', label: 'Settings', icon: SettingsIcon, on: path.startsWith('/settings') },
  ];

  // Invite links only make sense when signed out.
  useEffect(() => { if (path.startsWith('/join/')) navigate('/', { replace: true }); }, [path]);

  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <a className="nav-brand" {...linkProps('/')}>
          <img src="/icon.svg" alt="" width={32} height={32} />
          <span>{household}</span>
        </a>
        {tabs.map((t) => (
          <a key={t.to} className={`nav-item${t.on ? ' on' : ''}`} aria-current={t.on ? 'page' : undefined} {...linkProps(t.to)}>
            <t.icon size={22} aria-hidden="true" />
            <span>{t.label}</span>
          </a>
        ))}
        {!live && <span className="nav-status" role="status">Reconnecting…</span>}
      </nav>
      <main className="content"><Screen path={path} /></main>
      <DeviceSheetHost />
    </div>
  );
}

export function App() {
  const phase = useStore((s) => s.phase);
  const hasHome = useStore((s) => !!s.home);
  const path = usePath();
  const joinToken = path.startsWith('/join/') ? decodeURIComponent(path.slice(6)) : null;

  let screen: React.ReactNode;
  if (phase === 'loading') screen = <div className="splash"><img src="/icon.svg" alt="Loading" width={72} height={72} /></div>;
  else if (phase === 'unreachable') {
    screen = (
      <div className="splash">
        <img src="/icon.svg" alt="" width={72} height={72} />
        <p>Can't reach your home right now. Trying again…</p>
        <p className="muted small">If you're away from home, check that you're connected the way your admin set up (for example your home Wi-Fi or VPN).</p>
      </div>
    );
  } else if (phase === 'setup') screen = <Setup />;
  else if (phase === 'signedout') screen = joinToken ? <Join token={joinToken} /> : <Login />;
  else screen = hasHome ? <Shell /> : null;

  return (
    <>
      {screen}
      <ConfirmHost />
      <Toasts />
    </>
  );
}
