// Settings: personal preferences for everyone, home management for admins.
import { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronRight, LogOut } from 'lucide-react';
import { api } from '../api';
import { Avatar, ColorPicker, Field, PageHeader, Segmented, Switch, useAction } from '../components/ui';
import { Icon } from '../icons';
import { linkProps } from '../router';
import { ACCENTS, loadHome, logout, savePrefs, toast, useStore } from '../store';
import type { Me } from '../types';
import { ConnectionForm } from './Connection';
import { SECTION_LABELS, resolveSections } from './Home';

const AVATAR_COLORS = ['#e8833a', '#3a8fe8', '#3ab87a', '#b25ae0', '#e0527a', '#d4a72c', '#2cb5c4', '#7a8794'];

function MenuLink({ to, icon, title, detail }: { to: string; icon: string; title: string; detail?: string }) {
  return (
    <a className="menu-link" {...linkProps(to)}>
      <span className="tile-icon small"><Icon name={icon} size={18} /></span>
      <span className="grow"><strong>{title}</strong>{detail && <span className="muted">{detail}</span>}</span>
      <ChevronRight size={18} className="muted" />
    </a>
  );
}

export function Settings() {
  const me = useStore((s) => s.me)!;
  const home = useStore((s) => s.home)!;
  return (
    <div className="page narrow">
      <PageHeader title="Settings" />
      <a className="profile-card" {...linkProps('/settings/you')}>
        <Avatar name={me.name} color={me.color} size={52} />
        <span className="grow"><strong>{me.name}</strong><span className="muted">{me.role.name} · @{me.username}</span></span>
        <ChevronRight size={18} className="muted" />
      </a>

      <h2 className="menu-title">This device</h2>
      <nav className="menu">
        <MenuLink to="/settings/appearance" icon="sun" title="Appearance" detail="Theme, color and tile size" />
        <MenuLink to="/settings/home-screen" icon="home" title="Home screen" detail="Choose and reorder sections" />
        <MenuLink to="/settings/install" icon="monitor" title="Install the app" detail="Add Hearth to your phone or tablet" />
      </nav>

      {me.perms.admin && (
        <>
          <h2 className="menu-title">{home.household}</h2>
          <nav className="menu">
            <MenuLink to="/settings/family" icon="baby" title="Family" detail="People, invites and what each role can do" />
            <MenuLink to="/settings/devices" icon="lightbulb" title="Devices" detail="Rename, move or hide devices" />
            <MenuLink to="/settings/rooms" icon="sofa" title="Rooms" detail="Add, rename, reorder or hide rooms" />
            <MenuLink to="/settings/connection" icon="plug" title="Connection"
              detail={home.connection.mode === 'demo' ? 'Demo home' : home.connection.connected ? 'Home Assistant · connected' : 'Home Assistant · offline'} />
          </nav>
        </>
      )}

      <button className="btn center-btn" onClick={logout}><LogOut size={16} /> Sign out</button>
    </div>
  );
}

export function YouSettings() {
  const me = useStore((s) => s.me)!;
  const [name, setName] = useState(me.name);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const profile = useAction();
  const password = useAction();

  const saveProfile = (patch: Record<string, unknown>) => profile.run(async () => {
    await api.patch<{ me: Me }>('/api/me', patch);
    await loadHome();
    toast('Saved', 'ok');
  });

  return (
    <div className="page narrow">
      <PageHeader title="You" back="/settings" />
      <form className="card stack" onSubmit={(e) => { e.preventDefault(); saveProfile({ name }); }}>
        <div className="row"><Avatar name={name || me.name} color={me.color} size={52} /><span className="muted">@{me.username} · {me.role.name}</span></div>
        <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required /></Field>
        <div className="field">
          <span className="field-label">Your color</span>
          <ColorPicker value={me.color} colors={AVATAR_COLORS} onChange={(color) => saveProfile({ color })} />
        </div>
        {profile.error && <p className="error" role="alert">{profile.error}</p>}
        <div className="row end"><button className="btn primary" disabled={profile.busy || name === me.name}>Save name</button></div>
      </form>

      <form className="card stack" onSubmit={(e) => {
        e.preventDefault();
        password.run(async () => {
          await api.patch('/api/me', { currentPassword: current, newPassword: next });
          setCurrent(''); setNext('');
          toast('Password changed. Other devices were signed out.', 'ok');
        });
      }}>
        <h3>Change password</h3>
        <Field label="Current password"><input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required /></Field>
        <Field label="New password" hint="At least 8 characters."><input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={8} required /></Field>
        {password.error && <p className="error" role="alert">{password.error}</p>}
        <div className="row end"><button className="btn primary" disabled={password.busy}>Change password</button></div>
      </form>
    </div>
  );
}

export function AppearanceSettings() {
  const prefs = useStore((s) => s.me!.prefs);
  return (
    <div className="page narrow">
      <PageHeader title="Appearance" subtitle="These choices are yours; everyone can pick their own." back="/settings" />
      <div className="card stack">
        <div className="field">
          <span className="field-label">Theme</span>
          <Segmented label="Theme" value={prefs.theme ?? 'system'} onChange={(theme) => savePrefs({ theme })}
            options={[{ value: 'system', label: 'Match device' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
        </div>
        <div className="field">
          <span className="field-label">Accent color</span>
          <ColorPicker value={prefs.accent ?? ACCENTS[0]} colors={ACCENTS} allowCustom onChange={(accent) => savePrefs({ accent })} />
        </div>
        <div className="control-row">
          <span><strong>Compact tiles</strong><br /><span className="muted small">Fit more devices on screen.</span></span>
          <Switch label="Compact tiles" checked={!!prefs.compact} onChange={(compact) => savePrefs({ compact })} />
        </div>
      </div>
    </div>
  );
}

export function HomeScreenSettings() {
  const saved = useStore((s) => s.me!.prefs.sections);
  const sections = resolveSections(saved);
  const move = (i: number, dir: -1 | 1) => {
    const next = [...sections];
    [next[i], next[i + dir]] = [next[i + dir], next[i]];
    savePrefs({ sections: next });
  };
  return (
    <div className="page narrow">
      <PageHeader title="Home screen" subtitle="Pick what shows on your home screen and in what order." back="/settings" />
      <ul className="card reorder">
        {sections.map((s, i) => (
          <li key={s.id}>
            <span className="grow"><strong>{SECTION_LABELS[s.id]}</strong></span>
            <button className="icon-btn" disabled={i === 0} aria-label={`Move ${SECTION_LABELS[s.id]} up`} onClick={() => move(i, -1)}><ArrowUp size={18} /></button>
            <button className="icon-btn" disabled={i === sections.length - 1} aria-label={`Move ${SECTION_LABELS[s.id]} down`} onClick={() => move(i, 1)}><ArrowDown size={18} /></button>
            <Switch label={`Show ${SECTION_LABELS[s.id]}`} checked={s.on}
              onChange={(on) => savePrefs({ sections: sections.map((x) => (x.id === s.id ? { ...x, on } : x)) })} />
          </li>
        ))}
      </ul>
      <p className="muted hint">To change your favorites, open any device and tap the star.</p>
    </div>
  );
}

export function InstallSettings() {
  return (
    <div className="page narrow">
      <PageHeader title="Install the app" subtitle="Hearth works like a regular app once it's on your home screen." back="/settings" />
      <div className="card stack">
        <h3>iPhone or iPad</h3>
        <ol className="steps"><li>Open this page in Safari.</li><li>Tap the Share button.</li><li>Choose <strong>Add to Home Screen</strong>.</li></ol>
      </div>
      <div className="card stack">
        <h3>Android</h3>
        <ol className="steps"><li>Open this page in Chrome.</li><li>Tap the ⋮ menu.</li><li>Choose <strong>Add to Home screen</strong> or <strong>Install app</strong>.</li></ol>
      </div>
      <div className="card stack">
        <h3>Computer</h3>
        <ol className="steps"><li>Open this page in Chrome or Edge.</li><li>Click the install icon at the right of the address bar.</li></ol>
      </div>
      <p className="muted hint">Android and desktop browsers only offer “Install” when the app is opened over a secure (https) address. Over plain http you can still add a home-screen shortcut.</p>
    </div>
  );
}

export function ConnectionSettings() {
  const supervisor = useStore((s) => s.supervisor);
  const household = useStore((s) => s.home!.household);
  const [name, setName] = useState(household);
  const { busy, error, run } = useAction();
  const [version, setVersion] = useState(0);
  return (
    <div className="page narrow">
      <PageHeader title="Connection" back="/settings" />
      <form className="card stack" onSubmit={(e) => {
        e.preventDefault();
        run(async () => { await api.patch('/api/admin/household', { name }); await loadHome(); toast('Saved', 'ok'); });
      }}>
        <Field label="Home name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required /></Field>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row end"><button className="btn primary" disabled={busy || name === household}>Save</button></div>
      </form>
      <ConnectionForm key={version} supervisor={supervisor} onSaved={() => setVersion((v) => v + 1)} />
    </div>
  );
}
