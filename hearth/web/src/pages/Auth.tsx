// First-run setup, sign-in, and joining from an invite link.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Field, useAction } from '../components/ui';
import { ConnectionForm } from './Connection';
import { navigate } from '../router';
import { init, signedIn, useStore } from '../store';
import type { Me } from '../types';

function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <main className="auth">
      <div className="auth-card">
        <img src="/icon.svg" alt="" className="auth-logo" width={56} height={56} />
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
        {children}
      </div>
    </main>
  );
}

function AccountFields({ name, setName, username, setUsername, password, setPassword }: {
  name: string; setName: (v: string) => void; username: string; setUsername: (v: string) => void;
  password: string; setPassword: (v: string) => void;
}) {
  return (
    <>
      <Field label="Your name"><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={40} required /></Field>
      <Field label="Username" hint="Used to sign in. Letters and numbers, no spaces.">
        <input value={username} onChange={(e) => setUsername(e.target.value.trim())} autoComplete="username" autoCapitalize="none"
          spellCheck={false} maxLength={30} required />
      </Field>
      <Field label="Password" hint="At least 8 characters.">
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={8} required />
      </Field>
    </>
  );
}

export function Setup() {
  const supervisor = useStore((s) => s.supervisor);
  const [step, setStep] = useState<1 | 2>(1);
  const [household, setHousehold] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [me, setMe] = useState<Me | null>(null);
  const { busy, error, run } = useAction();

  if (step === 2 && me) {
    const finish = () => signedIn(me);
    return (
      <AuthShell title="Connect your devices" subtitle="Hearth controls your home through Home Assistant. You can also explore with a demo home first and connect later in Settings.">
        <ConnectionForm supervisor={supervisor} onSaved={finish} firstRun />
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Welcome to Hearth" subtitle="Let's set up your home. You'll be the admin and can invite your family next.">
      <form className="stack" onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          const res = await api.post<{ me: Me }>('/api/setup', { householdName: household, name, username, password });
          setMe(res.me);
          setStep(2);
        });
      }}>
        <Field label="Home name" hint="For example: The Harrell Home">
          <input value={household} onChange={(e) => setHousehold(e.target.value)} maxLength={40} required autoFocus />
        </Field>
        <AccountFields {...{ name, setName, username, setUsername, password, setPassword }} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary big" disabled={busy}>Create home</button>
      </form>
    </AuthShell>
  );
}

export function Login() {
  const household = useStore((s) => s.household);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  return (
    <AuthShell title={household || 'Hearth'} subtitle="Sign in to control your home.">
      <form className="stack" onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          const res = await api.post<{ me: Me }>('/api/login', { username, password });
          await signedIn(res.me);
        });
      }}>
        <Field label="Username">
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus />
        </Field>
        <Field label="Password">
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </Field>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary big" disabled={busy}>Sign in</button>
        <p className="muted small center">Forgot your password? Ask a home admin to reset it.</p>
      </form>
    </AuthShell>
  );
}

export function Join({ token }: { token: string }) {
  const [info, setInfo] = useState<{ household: string; roleName: string; label: string } | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();

  useEffect(() => {
    api.get<{ household: string; roleName: string; label: string }>(`/api/invites/${encodeURIComponent(token)}`)
      .then(setInfo).catch((err) => setInvalid(err.message));
  }, [token]);

  if (invalid) {
    return (
      <AuthShell title="Invite not available" subtitle={invalid}>
        <button className="btn" onClick={() => { navigate('/', { replace: true }); init(); }}>Go to sign in</button>
      </AuthShell>
    );
  }
  if (!info) return <AuthShell title="Loading…">{null}</AuthShell>;

  return (
    <AuthShell title={`Join ${info.household}`} subtitle={`You've been invited as ${/^[aeiou]/i.test(info.roleName) ? 'an' : 'a'} ${info.roleName}. Create your account to get started.`}>
      <form className="stack" onSubmit={(e) => {
        e.preventDefault();
        run(async () => {
          const res = await api.post<{ me: Me }>(`/api/invites/${encodeURIComponent(token)}/accept`, { name, username, password });
          navigate('/', { replace: true });
          await signedIn(res.me);
        });
      }}>
        <AccountFields {...{ name, setName, username, setUsername, password, setPassword }} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary big" disabled={busy}>Join home</button>
      </form>
    </AuthShell>
  );
}
