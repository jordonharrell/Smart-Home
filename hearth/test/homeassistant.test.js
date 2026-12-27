// Exercises the Home Assistant provider against a small stand-in server that
// speaks the same WebSocket protocol (auth, states, registries, events, services).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { HomeAssistantProvider, resolveEndpoints, testConnection } from '../server/providers/homeassistant.js';
import { startApp, until } from './helpers.js';

const TOKEN = 'good-token';

function fakeHomeAssistant() {
  const states = new Map([
    ['light.lamp', { entity_id: 'light.lamp', state: 'off', attributes: { friendly_name: 'Lamp', supported_color_modes: ['brightness'] }, last_changed: 't0' }],
    ['lock.door', { entity_id: 'lock.door', state: 'locked', attributes: { friendly_name: 'Door' }, last_changed: 't0' }],
    ['camera.porch', { entity_id: 'camera.porch', state: 'idle', attributes: { friendly_name: 'Porch Cam' }, last_changed: 't0' }],
    ['sensor.signal', { entity_id: 'sensor.signal', state: '-60', attributes: { friendly_name: 'WiFi signal', device_class: 'signal_strength' }, last_changed: 't0' }],
    ['light.secret', { entity_id: 'light.secret', state: 'off', attributes: { friendly_name: 'Hidden in HA' }, last_changed: 't0' }],
  ]);
  const calls = [];
  const sockets = new Set();
  const subscriptions = [];

  const http = createServer((req, res) => {
    if (req.url === '/api/camera_proxy/camera.porch' && req.headers.authorization === `Bearer ${TOKEN}`) {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      return res.end(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    }
    res.writeHead(401);
    res.end();
  });
  const wss = new WebSocketServer({ server: http, path: '/api/websocket' });

  const emit = (eventType, data) => {
    for (const sub of subscriptions) {
      if (sub.eventType === eventType && sub.ws.readyState === 1) {
        sub.ws.send(JSON.stringify({ id: sub.id, type: 'event', event: { event_type: eventType, data } }));
      }
    }
  };
  const setState = (id, state, attributes = {}) => {
    const cur = states.get(id);
    const next = { ...cur, state, attributes: { ...cur.attributes, ...attributes }, last_changed: 't1' };
    states.set(id, next);
    emit('state_changed', { entity_id: id, new_state: next, old_state: cur });
  };

  wss.on('connection', (ws) => {
    sockets.add(ws);
    ws.on('close', () => sockets.delete(ws));
    ws.send(JSON.stringify({ type: 'auth_required' }));
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      const ok = (result = null) => ws.send(JSON.stringify({ id: msg.id, type: 'result', success: true, result }));
      switch (msg.type) {
        case 'auth':
          if (msg.access_token === TOKEN) ws.send(JSON.stringify({ type: 'auth_ok' }));
          else { ws.send(JSON.stringify({ type: 'auth_invalid' })); ws.close(); }
          return;
        case 'get_config': return ok({ location_name: 'Fake Home', version: '2026.1.0', unit_system: { temperature: '°C' } });
        case 'get_states': return ok([...states.values()]);
        case 'config/area_registry/list': return ok([{ area_id: 'den', name: 'Den' }, { area_id: 'entry', name: 'Entry' }]);
        case 'config/device_registry/list': return ok([{ id: 'dev1', area_id: 'entry' }]);
        case 'config/entity_registry/list':
          return ok([
            { entity_id: 'light.lamp', area_id: 'den', device_id: null, hidden_by: null, disabled_by: null, entity_category: null },
            { entity_id: 'lock.door', area_id: null, device_id: 'dev1', hidden_by: null, disabled_by: null, entity_category: null },
            { entity_id: 'light.secret', area_id: 'den', device_id: null, hidden_by: 'user', disabled_by: null, entity_category: null },
          ]);
        case 'subscribe_events': subscriptions.push({ ws, id: msg.id, eventType: msg.event_type }); return ok();
        case 'ping': return ws.send(JSON.stringify({ id: msg.id, type: 'pong' }));
        case 'call_service': {
          calls.push(msg);
          const id = msg.target.entity_id;
          if (id === 'lock.door' && msg.service === 'unlock') {
            return ws.send(JSON.stringify({ id: msg.id, type: 'result', success: false, error: { code: 'home_assistant_error', message: 'Lock is jammed' } }));
          }
          if (msg.domain === 'light') setState(id, msg.service === 'turn_on' ? 'on' : 'off', msg.service_data.brightness_pct ? { brightness: Math.round(msg.service_data.brightness_pct * 2.55) } : {});
          return ok();
        }
        default: ws.send(JSON.stringify({ id: msg.id, type: 'result', success: false, error: { message: 'unknown command' } }));
      }
    });
  });

  return new Promise((resolve) => http.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${http.address().port}`,
    calls, setState,
    dropConnections: () => sockets.forEach((ws) => ws.terminate()),
    close: () => { sockets.forEach((ws) => ws.terminate()); wss.close(); http.close(); },
  })));
}

test('addresses typed by people resolve to the right endpoints', () => {
  assert.deepEqual(resolveEndpoints('homeassistant.local:8123'), {
    apiBase: 'http://homeassistant.local:8123/api', wsUrl: 'ws://homeassistant.local:8123/api/websocket',
  });
  assert.equal(resolveEndpoints(' https://ha.example.com/ ').wsUrl, 'wss://ha.example.com/api/websocket');
  assert.equal(resolveEndpoints('', { supervisor: true }).wsUrl, 'ws://supervisor/core/websocket');
  assert.throws(() => resolveEndpoints(''));
});

describe('Home Assistant connection', () => {
  let ha; let t; let admin;
  before(async () => {
    ha = await fakeHomeAssistant();
    t = await startApp({ provider: new HomeAssistantProvider({ url: ha.url, token: TOKEN }) });
    admin = await t.setup();
    await until(() => t.app.hub.connection.connected);
  });
  after(() => { t.close(); ha.close(); });

  const entity = async (id) => (await admin.get('/api/home')).data.entities.find((e) => e.id === id);

  test('the connection check reports success, a bad token, and an unreachable address', async () => {
    assert.deepEqual(await testConnection({ url: ha.url, token: TOKEN }), { ok: true, locationName: 'Fake Home', version: '2026.1.0' });
    assert.match((await testConnection({ url: ha.url, token: 'wrong' })).error, /rejected that token/);
    assert.match((await testConnection({ url: 'http://127.0.0.1:9', token: TOKEN })).error, /Couldn't reach/);
  });

  test('devices, rooms and units come from Home Assistant', async () => {
    const home = await admin.get('/api/home');
    assert.equal(home.data.connection.mode, 'homeassistant');
    assert.equal(home.data.temperatureUnit, '°C');
    assert.deepEqual(home.data.rooms.map((r) => r.name), ['Den', 'Entry']);
    const byId = Object.fromEntries(home.data.entities.map((e) => [e.id, e]));
    assert.equal(byId['light.lamp'].room, 'den');
    assert.equal(byId['lock.door'].room, 'entry', 'room is inherited from the device');
    assert.equal(byId['camera.porch'].room, null);
    assert.ok(!byId['light.secret'], 'entities hidden in Home Assistant stay hidden');
    assert.ok(!byId['sensor.signal'], 'diagnostic-style sensors are left out');
  });

  test('a command reaches Home Assistant and the new state comes back', async () => {
    const res = await admin.post('/api/entities/light.lamp/service', { service: 'turn_on', data: { brightness_pct: 40 } });
    assert.equal(res.status, 200);
    const call = ha.calls.at(-1);
    assert.deepEqual([call.domain, call.service, call.service_data, call.target], ['light', 'turn_on', { brightness_pct: 40 }, { entity_id: 'light.lamp' }]);
    const lamp = await until(async () => { const e = await entity('light.lamp'); return e.state === 'on' && e; });
    assert.equal(lamp.attrs.brightness, 102);
  });

  test('changes made elsewhere show up', async () => {
    ha.setState('lock.door', 'unlocked');
    await until(async () => (await entity('lock.door')).state === 'unlocked');
  });

  test("Home Assistant's own error message is passed on", async () => {
    const res = await admin.post('/api/entities/lock.door/service', { service: 'unlock' });
    assert.equal(res.status, 502);
    assert.match(res.data.error, /Door didn't respond: Lock is jammed/);
  });

  test('camera snapshots are fetched with the token and never expose it', async () => {
    const res = await admin.get('/api/camera/camera.porch/snapshot');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/jpeg');
    const home = JSON.stringify((await admin.get('/api/home')).data) + JSON.stringify((await admin.get('/api/admin/connection')).data);
    assert.ok(!home.includes(TOKEN));
  });

  test('it reconnects by itself after the connection drops', async () => {
    ha.dropConnections();
    await until(() => !t.app.hub.connection.connected);
    const offline = await admin.post('/api/entities/light.lamp/service', { service: 'turn_off' });
    assert.equal(offline.status, 503);
    await until(() => t.app.hub.connection.connected, 6000);
    assert.equal((await admin.post('/api/entities/light.lamp/service', { service: 'turn_off' })).status, 200);
    await until(async () => (await entity('light.lamp')).state === 'off');
  });

  test('an admin can switch between the demo home and Home Assistant', async () => {
    const bad = await admin.put('/api/admin/connection', { mode: 'homeassistant', url: ha.url, token: 'wrong' });
    assert.equal(bad.status, 400);
    assert.equal((await admin.get('/api/home')).data.connection.mode, 'homeassistant', 'a failed change keeps the working connection');
    assert.equal((await admin.put('/api/admin/connection', { mode: 'demo' })).status, 200);
    assert.equal((await admin.get('/api/home')).data.connection.mode, 'demo');
    const good = await admin.put('/api/admin/connection', { mode: 'homeassistant', url: ha.url, token: TOKEN });
    assert.equal(good.status, 200);
    assert.equal(good.data.status.connected, true);
    const saved = await admin.get('/api/admin/connection');
    assert.deepEqual([saved.data.mode, saved.data.url, saved.data.hasToken], ['homeassistant', ha.url, true]);
    // The token can be left blank later to keep the saved one.
    assert.equal((await admin.put('/api/admin/connection', { mode: 'homeassistant', url: ha.url, token: '' })).status, 200);
  });
});

describe('web app files', () => {
  let t;
  before(async () => { t = await startApp(); });
  after(() => t.close());

  test('unknown pages fall back to the app, and paths cannot escape the web folder', async () => {
    const page = await fetch(`${t.base}/rooms/kitchen`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    for (const path of ['/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/server/app.js', '/%E0%A4%A']) {
      const res = await fetch(t.base + path);
      const body = await res.text();
      assert.ok(!body.includes('"devDependencies"') && !body.includes('createServer'), `leaked a file for ${path}`);
    }
    assert.equal((await fetch(`${t.base}/assets/nope.js`)).status, 404);
    assert.equal((await fetch(`${t.base}/api/nope`)).status, 404);
  });
});
