// App state: who is signed in, the home's devices, and the live update stream.
import { useSyncExternalStore } from 'react';
import { api, ApiError } from './api';
import { predict } from './entity';
import type { Entity, HomeData, Me, Prefs } from './types';

export interface Toast { id: number; text: string; kind: 'info' | 'error' | 'ok' }

interface State {
  phase: 'loading' | 'setup' | 'signedout' | 'ready' | 'unreachable';
  household: string;
  supervisor: boolean;
  me: Me | null;
  home: HomeData | null;
  entities: Record<string, Entity>;
  live: boolean;            // live update stream is open
  activityTick: number;     // bumps when new activity is logged
  toasts: Toast[];
}

let state: State = {
  phase: 'loading', household: '', supervisor: false, me: null, home: null,
  entities: {}, live: false, activityTick: 0, toasts: [],
};

const listeners = new Set<() => void>();
function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

export function useStore<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    () => selector(state),
  );
}
export const getState = () => state;

// --- toasts ----------------------------------------------------------------
let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info') {
  const id = ++toastId;
  set({ toasts: [...state.toasts.slice(-2), { id, text, kind }] });
  setTimeout(() => set({ toasts: state.toasts.filter((t) => t.id !== id) }), kind === 'error' ? 6000 : 3500);
}
export const toastError = (err: unknown) => toast(err instanceof Error ? err.message : 'Something went wrong.', 'error');

// --- theme -----------------------------------------------------------------
export const ACCENTS = ['#e8833a', '#d9534f', '#d4487e', '#9b5de5', '#4f7cf7', '#1f9eb8', '#2fa36b', '#7c8b3f', '#6b7280'];

function readableOn(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? '#1d1a16' : '#ffffff';
}

export function applyTheme(prefs: Prefs) {
  const root = document.documentElement;
  const theme = prefs.theme ?? 'system';
  if (theme === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', theme);
  const accent = /^#[0-9a-fA-F]{6}$/.test(prefs.accent ?? '') ? prefs.accent! : ACCENTS[0];
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--on-accent', readableOn(accent));
  root.toggleAttribute('data-compact', !!prefs.compact);
  try { localStorage.setItem('hearth-theme', JSON.stringify({ theme, accent, compact: !!prefs.compact })); } catch { /* private mode */ }
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#17140f' : '#f5f1ea');
}

// Apply the last-used theme right away so there is no flash before sign-in.
try { applyTheme(JSON.parse(localStorage.getItem('hearth-theme') ?? '{}')); } catch { applyTheme({}); }

// --- session ---------------------------------------------------------------
interface Bootstrap { setupNeeded: boolean; household: string; supervisor: boolean; me: Me | null }

export async function init() {
  try {
    const boot = await api.get<Bootstrap>('/api/bootstrap');
    set({ household: boot.household, supervisor: boot.supervisor });
    if (boot.setupNeeded) return set({ phase: 'setup', me: null });
    if (!boot.me) return set({ phase: 'signedout', me: null });
    await signedIn(boot.me);
  } catch {
    set({ phase: 'unreachable' });
    setTimeout(init, 4000);
  }
}

export async function signedIn(me: Me) {
  applyTheme(me.prefs);
  set({ me });
  await loadHome();
  set({ phase: 'ready' });
  openStream();
}

export async function logout() {
  closeStream();
  await api.post('/api/logout').catch(() => {});
  set({ phase: 'signedout', me: null, home: null, entities: {} });
}

function handleAuthLoss(err: unknown) {
  if (err instanceof ApiError && err.status === 401 && state.phase === 'ready') {
    closeStream();
    set({ phase: 'signedout', me: null, home: null, entities: {} });
    return true;
  }
  return false;
}

// --- home data ---------------------------------------------------------------
export async function loadHome() {
  try {
    const home = await api.get<HomeData>('/api/home');
    const entities: Record<string, Entity> = {};
    for (const e of home.entities) entities[e.id] = e;
    applyTheme(home.me.prefs);
    set({ home, entities, me: home.me, household: home.household });
  } catch (err) {
    if (!handleAuthLoss(err)) throw err;
  }
}

let refreshTimer: number | undefined;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => { loadHome().catch(() => {}); }, 150);
}

// --- live updates ------------------------------------------------------------
let stream: EventSource | null = null;
let streamRetry: number | undefined;

function openStream() {
  closeStream();
  const es = new EventSource('/api/events');
  stream = es;
  es.addEventListener('hello', () => {
    // After a reconnect, catch up on anything missed while offline.
    if (!state.live) scheduleRefresh();
    set({ live: true });
  });
  es.addEventListener('entity', (e) => {
    const entity = JSON.parse((e as MessageEvent).data) as Entity;
    pending.delete(entity.id);
    set({ entities: { ...state.entities, [entity.id]: entity } });
  });
  es.addEventListener('remove', (e) => {
    const { id } = JSON.parse((e as MessageEvent).data);
    const { [id]: _gone, ...rest } = state.entities;
    set({ entities: rest });
  });
  es.addEventListener('refresh', scheduleRefresh);
  es.addEventListener('activity', () => set({ activityTick: state.activityTick + 1 }));
  es.addEventListener('signedout', () => { closeStream(); init(); });
  es.onerror = () => {
    set({ live: false });
    if (es.readyState === EventSource.CLOSED && stream === es) {
      // The browser gave up (for example the session ended). Re-check from scratch.
      clearTimeout(streamRetry);
      streamRetry = window.setTimeout(async () => {
        try {
          const boot = await api.get<Bootstrap>('/api/bootstrap');
          if (!boot.me) return handleAuthLoss(new ApiError(401, ''));
          openStream();
        } catch { openStream(); }
      }, 3000);
    }
  };
}

function closeStream() {
  clearTimeout(streamRetry);
  clearTimeout(refreshTimer);
  stream?.close();
  stream = null;
  set({ live: false });
}

// Phones suspend background tabs; refresh when the app comes back to the front.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.phase === 'ready') scheduleRefresh();
});

// --- device control ----------------------------------------------------------
// Entities with an optimistic state that the server has not confirmed yet.
const pending = new Map<string, number>();

export async function callService(entity: Entity, service: string, data: Record<string, unknown> = {}) {
  if (!entity.control) return toast(`${entity.name} is view-only for you.`);
  const guess = predict(entity, service, data);
  if (guess) {
    const optimistic = { ...entity, state: guess.state ?? entity.state, attrs: { ...entity.attrs, ...guess.attrs } };
    set({ entities: { ...state.entities, [entity.id]: optimistic } });
    const stamp = Date.now();
    pending.set(entity.id, stamp);
    // If the device never confirms, fall back to the truth.
    setTimeout(() => { if (pending.get(entity.id) === stamp) { pending.delete(entity.id); scheduleRefresh(); } }, 8000);
  }
  try {
    await api.post(`/api/entities/${encodeURIComponent(entity.id)}/service`, { service, data });
  } catch (err) {
    pending.delete(entity.id);
    if (!handleAuthLoss(err)) { toastError(err); scheduleRefresh(); }
  }
}

// --- preferences -------------------------------------------------------------
let prefsTimer: number | undefined;
export function savePrefs(patch: Partial<Prefs>) {
  if (!state.me) return;
  const prefs = { ...state.me.prefs, ...patch };
  const me = { ...state.me, prefs };
  applyTheme(prefs);
  set({ me, home: state.home ? { ...state.home, me } : null });
  clearTimeout(prefsTimer);
  prefsTimer = window.setTimeout(() => {
    api.patch('/api/me', { prefs }).catch(toastError);
  }, 400);
}
