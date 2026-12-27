// Live connection to Home Assistant over its WebSocket API.
// Keeps an in-memory mirror of states and registries, reconnects on its own,
// and exposes the same surface as the demo provider.
import { EventEmitter } from 'node:events';

const REQUEST_TIMEOUT = 15_000;
const PING_INTERVAL = 30_000;

/** Turns what the user typed into { apiBase, wsUrl }. */
export function resolveEndpoints(rawUrl, { supervisor = false } = {}) {
  if (supervisor) {
    return { apiBase: 'http://supervisor/core/api', wsUrl: 'ws://supervisor/core/websocket' };
  }
  let text = String(rawUrl ?? '').trim();
  if (!text) throw new Error('Enter your Home Assistant address.');
  if (!/^https?:\/\//i.test(text)) text = `http://${text}`;
  let url;
  try { url = new URL(text); } catch { throw new Error('That address does not look right. Example: http://homeassistant.local:8123'); }
  const base = `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
  return { apiBase: `${base}/api`, wsUrl: `${base.replace(/^http/i, 'ws')}/api/websocket` };
}

export class HomeAssistantProvider extends EventEmitter {
  mode = 'homeassistant';
  status = { connected: false, error: 'Connecting…' };
  states = new Map();
  areas = [];
  entityAreas = new Map();
  entityInfo = new Map();
  config = { temperatureUnit: '°F', locationName: 'Home' };

  #token; #endpoints; #ws = null; #nextId = 1; #pending = new Map();
  #stopped = false; #retry = 0; #reconnectTimer = null; #pingTimer = null; #registryTimer = null;

  constructor({ url, token, supervisor = false }) {
    super();
    this.#token = token;
    this.#endpoints = resolveEndpoints(url, { supervisor });
  }

  async start() {
    this.#connect();
  }

  stop() {
    this.#stopped = true;
    clearTimeout(this.#reconnectTimer);
    clearTimeout(this.#registryTimer);
    clearInterval(this.#pingTimer);
    this.#failPending(new Error('Connection closed'));
    try { this.#ws?.close(); } catch { /* already closed */ }
    this.removeAllListeners();
  }

  #setStatus(connected, error = null) {
    this.status = { connected, error };
    this.emit('status', this.status);
  }

  #failPending(err) {
    for (const { reject, timer } of this.#pending.values()) { clearTimeout(timer); reject(err); }
    this.#pending.clear();
  }

  #connect() {
    if (this.#stopped) return;
    let ws;
    try {
      ws = new WebSocket(this.#endpoints.wsUrl);
    } catch (err) {
      this.#setStatus(false, `Can't reach Home Assistant: ${err.message}`);
      return this.#scheduleReconnect();
    }
    this.#ws = ws;
    let authed = false;

    ws.addEventListener('message', (event) => {
      let msgs;
      try { msgs = JSON.parse(event.data); } catch { return; }
      for (const msg of Array.isArray(msgs) ? msgs : [msgs]) {
        if (msg.type === 'auth_required') {
          ws.send(JSON.stringify({ type: 'auth', access_token: this.#token }));
        } else if (msg.type === 'auth_ok') {
          authed = true;
          this.#retry = 0;
          this.#onReady().catch((err) => {
            this.#setStatus(false, `Home Assistant error: ${err.message}`);
            try { ws.close(); } catch { /* ignore */ }
          });
        } else if (msg.type === 'auth_invalid') {
          this.#setStatus(false, 'Home Assistant rejected the access token. Create a new long-lived token and update it in Settings.');
          this.#retry = Math.max(this.#retry, 6); // back off hard; a bad token will not fix itself
        } else {
          this.#onMessage(msg);
        }
      }
    });

    ws.addEventListener('close', () => {
      if (this.#ws !== ws) return;
      clearInterval(this.#pingTimer);
      this.#failPending(new Error('Lost connection to Home Assistant'));
      if (this.#stopped) return;
      if (authed || this.status.connected || !this.status.error || this.status.error === 'Connecting…') {
        this.#setStatus(false, authed ? 'Lost connection to Home Assistant. Reconnecting…' : "Can't reach Home Assistant. Check the address and that it is running.");
      }
      this.#scheduleReconnect();
    });
    ws.addEventListener('error', () => { /* 'close' follows and handles it */ });
  }

  #scheduleReconnect() {
    if (this.#stopped) return;
    const delay = Math.min(60_000, 1000 * 2 ** Math.min(this.#retry++, 6));
    this.#reconnectTimer = setTimeout(() => this.#connect(), delay);
    this.#reconnectTimer.unref?.();
  }

  #send(payload) {
    const ws = this.#ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Home Assistant is not connected'));
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error('Home Assistant did not respond in time'));
      }, REQUEST_TIMEOUT);
      this.#pending.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ id, ...payload }));
    });
  }

  #onMessage(msg) {
    if (msg.type === 'result' || msg.type === 'pong') {
      const pending = this.#pending.get(msg.id);
      if (!pending) return;
      this.#pending.delete(msg.id);
      clearTimeout(pending.timer);
      if (msg.type === 'pong' || msg.success) pending.resolve(msg.result);
      else pending.reject(new Error(msg.error?.message ?? 'Home Assistant refused the request'));
      return;
    }
    if (msg.type !== 'event') return;
    const event = msg.event;
    if (event.event_type === 'state_changed') {
      const { entity_id: id, new_state: next } = event.data;
      if (next) {
        const state = { state: next.state, attributes: next.attributes ?? {}, last_changed: next.last_changed };
        this.states.set(id, state);
        this.emit('state', id, state);
      } else {
        this.states.delete(id);
        this.emit('state', id, null);
      }
    } else if (/_registry_updated$/.test(event.event_type)) {
      // Registry edits often arrive in bursts; reload once things settle.
      clearTimeout(this.#registryTimer);
      this.#registryTimer = setTimeout(() => {
        this.#loadRegistries().then(() => this.emit('registry')).catch(() => {});
      }, 500);
    }
  }

  async #onReady() {
    const [config, states] = await Promise.all([this.#send({ type: 'get_config' }), this.#send({ type: 'get_states' })]);
    this.config = {
      temperatureUnit: config?.unit_system?.temperature ?? '°F',
      locationName: config?.location_name ?? 'Home',
      timeZone: config?.time_zone ?? null,
    };
    this.states = new Map(states.map((s) => [
      s.entity_id, { state: s.state, attributes: s.attributes ?? {}, last_changed: s.last_changed },
    ]));
    await this.#loadRegistries();
    await this.#send({ type: 'subscribe_events', event_type: 'state_changed' });
    for (const type of ['area_registry_updated', 'entity_registry_updated', 'device_registry_updated']) {
      await this.#send({ type: 'subscribe_events', event_type: type }).catch(() => {});
    }
    clearInterval(this.#pingTimer);
    this.#pingTimer = setInterval(() => {
      this.#send({ type: 'ping' }).catch(() => { try { this.#ws?.close(); } catch { /* ignore */ } });
    }, PING_INTERVAL);
    this.#pingTimer.unref?.();
    this.#setStatus(true);
    this.emit('registry');
  }

  async #loadRegistries() {
    const safe = (type) => this.#send({ type }).catch(() => []);
    const [areas, devices, entities] = await Promise.all([
      safe('config/area_registry/list'), safe('config/device_registry/list'), safe('config/entity_registry/list'),
    ]);
    this.areas = areas.map((a) => ({ id: a.area_id, name: a.name }));
    const deviceArea = new Map(devices.map((d) => [d.id, d.area_id]));
    const entityAreas = new Map();
    const entityInfo = new Map();
    for (const e of entities) {
      const area = e.area_id ?? deviceArea.get(e.device_id) ?? null;
      if (area) entityAreas.set(e.entity_id, area);
      entityInfo.set(e.entity_id, {
        hidden: e.hidden_by != null || e.disabled_by != null,
        diagnostic: e.entity_category != null,
      });
    }
    this.entityAreas = entityAreas;
    this.entityInfo = entityInfo;
  }

  async callService(domain, service, data, entityId) {
    await this.#send({
      type: 'call_service', domain, service, service_data: data ?? {}, target: { entity_id: entityId },
    });
  }

  async cameraSnapshot(entityId) {
    const res = await fetch(`${this.#endpoints.apiBase}/camera_proxy/${encodeURIComponent(entityId)}`, {
      headers: { Authorization: `Bearer ${this.#token}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    if (!res.ok) throw new Error(`Camera returned ${res.status}`);
    return {
      contentType: res.headers.get('content-type') ?? 'image/jpeg',
      body: Buffer.from(await res.arrayBuffer()),
    };
  }
}

/** One-shot check used by the setup screen: can we connect and sign in? */
export function testConnection({ url, token, supervisor = false }, timeoutMs = 8000) {
  return new Promise((resolve) => {
    let endpoints;
    try { endpoints = resolveEndpoints(url, { supervisor }); } catch (err) { return resolve({ ok: false, error: err.message }); }
    if (!token) return resolve({ ok: false, error: 'Paste a long-lived access token.' });
    let ws;
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws?.close(); } catch { /* ignore */ }
      resolve(result);
    };
    const unreachable = { ok: false, error: "Couldn't reach Home Assistant at that address. Check it is running and that this device is on the same network." };
    const timer = setTimeout(() => finish(unreachable), timeoutMs);
    try { ws = new WebSocket(endpoints.wsUrl); } catch { return finish(unreachable); }
    ws.addEventListener('message', (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: token }));
      else if (msg.type === 'auth_ok') ws.send(JSON.stringify({ id: 1, type: 'get_config' }));
      else if (msg.type === 'auth_invalid') finish({ ok: false, error: 'Home Assistant rejected that token. Create a new long-lived access token and paste it again.' });
      else if (msg.type === 'result' && msg.id === 1) {
        finish({ ok: true, locationName: msg.result?.location_name ?? 'Home', version: msg.result?.version ?? null });
      }
    });
    ws.addEventListener('error', () => finish(unreachable));
    ws.addEventListener('close', () => finish(unreachable));
  });
}
