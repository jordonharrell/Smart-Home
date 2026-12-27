// Connect to Home Assistant, or use the built-in demo home.
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Field, useAction } from '../components/ui';
import { loadHome, toast, useStore } from '../store';
import type { Connection } from '../types';

interface Current { mode: 'demo' | 'homeassistant'; url: string; hasToken: boolean; supervisor: boolean; usingSupervisor: boolean; status: Connection }

export function ConnectionForm({ supervisor, onSaved, firstRun = false }: { supervisor: boolean; onSaved: () => void; firstRun?: boolean }) {
  const [current, setCurrent] = useState<Current | null>(null);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [tested, setTested] = useState<string | null>(null);
  const { busy, error, run, setError } = useAction();

  useEffect(() => {
    api.get<Current>('/api/admin/connection').then((c) => { setCurrent(c); setUrl(c.url); }).catch(() => {});
  }, []);

  const save = (body: Record<string, unknown>, message: string) => run(async () => {
    await api.put('/api/admin/connection', body);
    await loadHome();
    toast(message, 'ok');
    onSaved();
  });

  const test = () => run(async () => {
    setTested(null);
    const res = await api.post<{ ok: boolean; error?: string; locationName?: string; version?: string }>('/api/admin/connection/test', { url, token });
    if (!res.ok) throw new Error(res.error);
    setTested(`Connected to “${res.locationName}”${res.version ? ` (Home Assistant ${res.version})` : ''}.`);
  });

  // Live status from the app's own data stream, so this never shows a stale state.
  const live = useStore((s) => s.home?.connection);
  const status = live ?? current?.status;
  const usingHa = current?.mode === 'homeassistant';
  return (
    <div className="stack">
      {!firstRun && current && status && (
        <p className={`notice ${status.connected ? 'ok' : 'warn'}`}>
          {status.mode === 'demo' ? 'Using the demo home. Nothing here controls real devices.'
            : status.connected ? 'Connected to Home Assistant.'
              : status.error ?? 'Not connected.'}
        </p>
      )}

      {supervisor && (
        <section className="card stack">
          <h3>This Home Assistant</h3>
          <p className="muted">Hearth is running as a Home Assistant add-on, so it can connect on its own. No address or token needed.</p>
          <button className="btn primary" disabled={busy || (usingHa && current?.usingSupervisor)}
            onClick={() => save({ mode: 'homeassistant', supervisor: true }, 'Connected to Home Assistant')}>
            {usingHa && current?.usingSupervisor ? 'Connected' : 'Connect automatically'}
          </button>
        </section>
      )}

      <form className="card stack" onSubmit={(e) => { e.preventDefault(); save({ mode: 'homeassistant', url, token }, 'Connected to Home Assistant'); }}>
        <h3>{supervisor ? 'A different Home Assistant' : 'Home Assistant'}</h3>
        <Field label="Address" hint="Where you open Home Assistant, for example http://homeassistant.local:8123">
          <input value={url} onChange={(e) => { setUrl(e.target.value); setTested(null); setError(null); }}
            placeholder="http://homeassistant.local:8123" inputMode="url" autoCapitalize="none" spellCheck={false} required />
        </Field>
        <Field label="Long-lived access token"
          hint={<>In Home Assistant: your profile (bottom left) › Security › Long-lived access tokens › Create token.{current?.hasToken && ' Leave blank to keep the saved token.'}</>}>
          <input type="password" value={token} onChange={(e) => { setToken(e.target.value); setTested(null); setError(null); }}
            autoComplete="off" required={!current?.hasToken} placeholder={current?.hasToken ? 'Saved' : ''} />
        </Field>
        {error && <p className="error" role="alert">{error}</p>}
        {tested && <p className="notice ok">{tested}</p>}
        <div className="row end">
          <button type="button" className="btn" disabled={busy || !url} onClick={test}>Test</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</button>
        </div>
      </form>

      <section className="card stack">
        <h3>Demo home</h3>
        <p className="muted">A pretend house with lights, locks, cameras and a thermostat. Good for trying things out and setting up your family before connecting real devices.</p>
        <button className="btn" disabled={busy || (!firstRun && current?.mode === 'demo')}
          onClick={() => (firstRun && current?.mode === 'demo' ? onSaved() : save({ mode: 'demo' }, 'Using the demo home'))}>
          {firstRun ? 'Explore the demo home' : current?.mode === 'demo' ? 'In use' : 'Switch to demo home'}
        </button>
      </section>
    </div>
  );
}
