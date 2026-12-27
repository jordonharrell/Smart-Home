import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, until } from './helpers.js';
import { wallClock } from '../server/routines.js';

describe('setup and sign-in', () => {
  let t;
  before(async () => { t = await startApp(); });
  after(() => t.close());

  test('a fresh home needs setup and rejects the API until then', async () => {
    const c = t.client();
    assert.equal((await c.get('/api/bootstrap')).data.setupNeeded, true);
    assert.equal((await c.get('/api/home')).status, 401);
  });

  test('setup validates input, creates the admin, and only works once', async () => {
    const c = t.client();
    const weak = await c.post('/api/setup', { householdName: 'H', name: 'Pat', username: 'pat', password: 'short' });
    assert.equal(weak.status, 400);
    const admin = await t.setup();
    const boot = await admin.get('/api/bootstrap');
    assert.equal(boot.data.setupNeeded, false);
    assert.equal(boot.data.me.perms.admin, true);
    assert.equal(boot.data.household, 'Test Home');
    const again = await t.client().post('/api/setup', { householdName: 'X', name: 'Eve', username: 'eve', password: 'password-123' });
    assert.equal(again.status, 403);
  });

  test('login checks the password and the session cookie is HttpOnly', async () => {
    const c = t.client();
    assert.equal((await c.post('/api/login', { username: 'pat', password: 'nope-nope' })).status, 401);
    const ok = await c.post('/api/login', { username: 'PAT', password: 'correct-horse' });
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('set-cookie'), /HttpOnly/);
    assert.equal((await c.get('/api/home')).status, 200);
    await c.post('/api/logout');
    assert.equal((await c.get('/api/home')).status, 401);
  });

  test('writes without the app header are refused (cross-site protection)', async () => {
    const c = t.client();
    const res = await c.raw('POST', '/api/login', { username: 'pat', password: 'correct-horse' }, { 'X-Requested-With': 'evil' });
    assert.equal(res.status, 403);
  });

  test('repeated wrong passwords get locked out', async () => {
    const c = t.client();
    let last;
    for (let i = 0; i < 9; i++) last = await c.post('/api/login', { username: 'lockme', password: 'wrong-wrong' });
    assert.equal(last.status, 429);
  });
});

describe('devices and permissions', () => {
  let t; let admin; let kid; let guest;
  before(async () => {
    t = await startApp();
    admin = await t.setup();
    kid = await t.addPerson(admin, 'kiddo', 'kid');
    guest = await t.addPerson(admin, 'visitor', 'guest');
  });
  after(() => t.close());

  const ids = (res) => res.data.entities.map((e) => e.id);

  test('admin sees the whole demo home', async () => {
    const home = await admin.get('/api/home');
    assert.equal(home.data.connection.connected, true);
    assert.ok(ids(home).includes('lock.front_door'));
    assert.ok(ids(home).includes('camera.doorbell'));
    assert.equal(home.data.rooms.length, 7);
  });

  test('a kid sees lights but not locks or cameras, and climate is view-only', async () => {
    const home = await kid.get('/api/home');
    assert.ok(ids(home).includes('light.kitchen_ceiling'));
    assert.ok(!ids(home).includes('lock.front_door'));
    assert.ok(!ids(home).includes('camera.doorbell'));
    assert.ok(!ids(home).includes('cover.garage_door'), 'garage door counts as security');
    assert.ok(ids(home).includes('cover.living_room_blinds'));
    const thermostat = home.data.entities.find((e) => e.id === 'climate.thermostat');
    assert.equal(thermostat.control, false);
  });

  test('controlling a device changes its state', async () => {
    const res = await admin.post('/api/entities/light.living_room_lamp/service', { service: 'turn_on', data: { brightness_pct: 50 } });
    assert.equal(res.status, 200);
    const home = await admin.get('/api/home');
    const lamp = home.data.entities.find((e) => e.id === 'light.living_room_lamp');
    assert.equal(lamp.state, 'on');
    assert.equal(lamp.attrs.brightness, 128);
  });

  test('a kid cannot unlock the door, change the thermostat, or see a camera', async () => {
    assert.equal((await kid.post('/api/entities/lock.front_door/service', { service: 'unlock' })).status, 404);
    assert.equal((await kid.post('/api/entities/climate.thermostat/service', { service: 'set_temperature', data: { temperature: 80 } })).status, 403);
    assert.equal((await kid.get('/api/camera/camera.doorbell/snapshot')).status, 404);
    const home = await admin.get('/api/home');
    assert.equal(home.data.entities.find((e) => e.id === 'lock.front_door').state, 'locked');
  });

  test('unknown services and unexpected fields are refused', async () => {
    assert.equal((await admin.post('/api/entities/light.porch/service', { service: 'unlock' })).status, 400);
    assert.equal((await admin.post('/api/entities/light.porch/service', { service: 'turn_on', data: { entity_id: 'lock.front_door' } })).status, 400);
    assert.equal((await admin.post('/api/entities/light.porch/service', { service: 'turn_on', data: { brightness_pct: 900 } })).status, 400);
  });

  test('camera snapshots work for people who may see them', async () => {
    const res = await admin.get('/api/camera/camera.doorbell/snapshot');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /svg/);
  });

  test('admin-only pages are closed to everyone else', async () => {
    assert.equal((await kid.get('/api/admin/family')).status, 403);
    assert.equal((await guest.put('/api/admin/connection', { mode: 'demo' })).status, 403);
    assert.equal((await kid.get('/api/activity')).status, 403);
  });

  test('limiting a role to certain rooms hides everything else', async () => {
    const family = await admin.get('/api/admin/family');
    const guestRole = family.data.roles.find((r) => r.id === 'guest');
    const res = await admin.patch('/api/admin/roles/guest', { perms: { ...guestRole.perms, rooms: ['living_room'] } });
    assert.equal(res.status, 200);
    const home = await guest.get('/api/home');
    assert.deepEqual(home.data.rooms.map((r) => r.id), ['living_room']);
    assert.ok(home.data.entities.length > 0);
    assert.ok(home.data.entities.every((e) => e.room === 'living_room'));
    assert.equal((await guest.post('/api/entities/light.kitchen_ceiling/service', { service: 'turn_off' })).status, 404);
  });

  test('renaming, moving and hiding a device applies to everyone', async () => {
    await admin.patch('/api/admin/devices/switch.coffee_maker', { name: 'Espresso', roomId: 'living_room', icon: 'coffee' });
    let home = await kid.get('/api/home');
    const coffee = home.data.entities.find((e) => e.id === 'switch.coffee_maker');
    assert.deepEqual([coffee.name, coffee.room, coffee.icon], ['Espresso', 'living_room', 'coffee']);
    await admin.patch('/api/admin/devices/switch.coffee_maker', { hidden: true });
    home = await kid.get('/api/home');
    assert.ok(!ids(home).includes('switch.coffee_maker'));
    assert.equal((await kid.post('/api/entities/switch.coffee_maker/service', { service: 'turn_on' })).status, 404);
    const devices = await admin.get('/api/admin/devices');
    assert.equal(devices.data.entities.find((e) => e.id === 'switch.coffee_maker').hidden, true);
  });

  test('custom rooms can be created, ordered, and deleted', async () => {
    const made = await admin.post('/api/admin/rooms', { name: 'Playroom', icon: 'gamepad-2' });
    const roomId = made.data.room.id;
    await admin.patch('/api/admin/devices/light.kids_night_light', { roomId });
    let home = await admin.get('/api/home');
    assert.equal(home.data.entities.find((e) => e.id === 'light.kids_night_light').room, roomId);
    await admin.put('/api/admin/rooms/order', { ids: [roomId, 'kitchen'] });
    home = await admin.get('/api/home');
    assert.deepEqual(home.data.rooms.slice(0, 2).map((r) => r.id), [roomId, 'kitchen']);
    assert.equal((await admin.del('/api/admin/rooms/kitchen')).status, 400, 'provider rooms cannot be deleted');
    assert.equal((await admin.del(`/api/admin/rooms/${roomId}`)).status, 200);
    home = await admin.get('/api/home');
    assert.equal(home.data.entities.find((e) => e.id === 'light.kids_night_light').room, 'kids_room');
  });

  test('activity records who did what', async () => {
    await kid.post('/api/entities/light.kitchen_ceiling/service', { service: 'turn_off' });
    const log = await admin.get('/api/activity');
    const entry = log.data.items.find((i) => i.entityId === 'light.kitchen_ceiling');
    assert.equal(entry.userName, 'kiddo');
    assert.equal(entry.summary, 'turned off Kitchen Lights');
  });

  test('live updates stream only what each person may see', async () => {
    const listen = async (person) => {
      const res = await fetch(`${t.base}/api/events`, { headers: { Cookie: person.cookie } });
      const seen = [];
      const reader = res.body.getReader();
      (async () => {
        const decoder = new TextDecoder();
        for (;;) {
          const { value, done } = await reader.read().catch(() => ({ done: true }));
          if (done) return;
          seen.push(decoder.decode(value));
        }
      })();
      return { seen, stop: () => reader.cancel() };
    };
    const adminStream = await listen(admin);
    const kidStream = await listen(kid);
    await until(() => adminStream.seen.join('').includes('hello') && kidStream.seen.join('').includes('hello'));
    await admin.post('/api/entities/lock.front_door/service', { service: 'unlock' });
    await admin.post('/api/entities/light.porch/service', { service: 'turn_on' });
    await until(() => adminStream.seen.join('').includes('light.porch') && kidStream.seen.join('').includes('light.porch'));
    assert.ok(adminStream.seen.join('').includes('lock.front_door'));
    assert.ok(!kidStream.seen.join('').includes('lock.front_door'), 'kid must not receive lock updates');
    adminStream.stop();

    // Signing out ends that person's stream; nothing more is sent to it.
    await kid.post('/api/logout');
    await until(() => kidStream.seen.join('').includes('signedout'));
    const before = kidStream.seen.length;
    await admin.post('/api/entities/light.porch/service', { service: 'turn_off' });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(kidStream.seen.length, before);
    kidStream.stop();
  });
});

describe('family management', () => {
  let t; let admin;
  before(async () => { t = await startApp(); admin = await t.setup(); });
  after(() => t.close());

  test('an invite link lets someone join with the chosen role, once', async () => {
    const made = await admin.post('/api/admin/invites', { roleId: 'kid', label: 'For Sam' });
    const { token } = made.data.invite;
    const visitor = t.client();
    const info = await visitor.get(`/api/invites/${token}`);
    assert.deepEqual([info.data.household, info.data.roleName], ['Test Home', 'Kid']);
    const joined = await visitor.post(`/api/invites/${token}/accept`, { name: 'Sam', username: 'sam', password: 'password-123' });
    assert.equal(joined.status, 200);
    assert.equal(joined.data.me.role.id, 'kid');
    assert.equal((await visitor.get('/api/home')).status, 200);
    assert.equal((await t.client().get(`/api/invites/${token}`)).status, 404);
    assert.equal((await t.client().post('/api/invites/bogus/accept', { name: 'X', username: 'xx', password: 'password-123' })).status, 404);
  });

  test('usernames are unique regardless of case', async () => {
    const res = await admin.post('/api/admin/users', { name: 'Sam 2', username: 'SAM', password: 'password-123', roleId: 'kid' });
    assert.equal(res.status, 400);
  });

  test('the last admin cannot be demoted, disabled or removed', async () => {
    const me = (await admin.get('/api/bootstrap')).data.me;
    assert.equal((await admin.patch(`/api/admin/users/${me.id}`, { roleId: 'adult' })).status, 400);
    assert.equal((await admin.patch(`/api/admin/users/${me.id}`, { disabled: true })).status, 400);
    assert.equal((await admin.del(`/api/admin/users/${me.id}`)).status, 400);
    assert.equal((await admin.patch('/api/admin/roles/admin', { perms: { admin: false, rooms: 'all', categories: {} } })).status, 400);
  });

  test('changing a role takes effect immediately; disabling signs the person out', async () => {
    const sam = t.client();
    await sam.post('/api/login', { username: 'sam', password: 'password-123' });
    const samId = (await sam.get('/api/bootstrap')).data.me.id;
    assert.equal((await sam.post('/api/entities/lock.front_door/service', { service: 'unlock' })).status, 404);
    await admin.patch(`/api/admin/users/${samId}`, { roleId: 'adult' });
    assert.equal((await sam.post('/api/entities/lock.front_door/service', { service: 'unlock' })).status, 200);
    await admin.patch(`/api/admin/users/${samId}`, { disabled: true });
    assert.equal((await sam.get('/api/home')).status, 401);
    assert.equal((await t.client().post('/api/login', { username: 'sam', password: 'password-123' })).status, 401);
  });

  test('custom roles can be created, used and only deleted when empty', async () => {
    const perms = { admin: false, manageRoutines: false, viewActivity: true, rooms: 'all', categories: { lights: 'view' } };
    const made = await admin.post('/api/admin/roles', { name: 'Grandparent', perms });
    assert.equal(made.status, 200);
    const role = made.data.role;
    assert.equal(role.perms.categories.lights, 'view');
    assert.equal(role.perms.categories.security, 'none');
    const gran = await t.addPerson(admin, 'gran', role.id);
    const home = await gran.get('/api/home');
    assert.ok(home.data.entities.length > 0 && home.data.entities.every((e) => e.domain === 'light' && !e.control));
    assert.equal((await admin.del(`/api/admin/roles/${role.id}`)).status, 400);
    assert.equal((await admin.del('/api/admin/roles/kid')).status, 400, 'built-in roles stay');
  });

  test('people can change their own password, name and preferences', async () => {
    const pat = t.client();
    await pat.post('/api/login', { username: 'pat', password: 'correct-horse' });
    assert.equal((await pat.patch('/api/me', { currentPassword: 'wrong', newPassword: 'new-password-1' })).status, 400);
    assert.equal((await pat.patch('/api/me', { currentPassword: 'correct-horse', newPassword: 'new-password-1' })).status, 200);
    assert.equal((await admin.get('/api/home')).status, 401, 'other sessions are signed out');
    const prefs = { theme: 'dark', favorites: ['light.porch'] };
    const res = await pat.patch('/api/me', { name: 'Patricia', prefs });
    assert.deepEqual([res.data.me.name, res.data.me.prefs], ['Patricia', prefs]);
    admin = pat;
  });
});

describe('routines', () => {
  let t; let admin; let kid;
  before(async () => { t = await startApp(); admin = await t.setup(); kid = await t.addPerson(admin, 'kiddo', 'kid'); });
  after(() => t.close());

  let routineId;
  test('an adult can create a routine; a kid cannot', async () => {
    const body = {
      name: 'Bedtime', icon: 'moon', color: '#3a8fe8',
      actions: [
        { entityId: 'light.kitchen_ceiling', service: 'turn_off' },
        { entityId: 'lock.front_door', service: 'lock' },
        { entityId: 'light.bedroom_lamps', service: 'turn_on', data: { brightness_pct: 20 } },
      ],
      schedule: { time: '21:00', days: [0, 1, 2, 3, 4], enabled: true },
    };
    assert.equal((await kid.post('/api/routines', body)).status, 403);
    const made = await admin.post('/api/routines', body);
    assert.equal(made.status, 200);
    routineId = made.data.routine.id;
    assert.equal((await admin.post('/api/routines', { name: 'Bad', actions: [{ entityId: 'light.porch', service: 'unlock' }] })).status, 400);
    assert.equal((await admin.post('/api/routines', { name: 'Empty', actions: [] })).status, 400);
  });

  test('running a routine performs its actions', async () => {
    await admin.post('/api/entities/lock.front_door/service', { service: 'unlock' });
    const run = await admin.post(`/api/routines/${routineId}/run`);
    assert.deepEqual([run.data.done, run.data.total], [3, 3]);
    const home = await admin.get('/api/home');
    const state = (id) => home.data.entities.find((e) => e.id === id).state;
    assert.deepEqual([state('light.kitchen_ceiling'), state('lock.front_door'), state('light.bedroom_lamps')], ['off', 'locked', 'on']);
  });

  test('a kid running it only affects devices they may control, and lock names stay hidden', async () => {
    await admin.post('/api/entities/lock.front_door/service', { service: 'unlock' });
    await admin.post('/api/entities/light.kitchen_ceiling/service', { service: 'turn_on' });
    const kidHome = await kid.get('/api/home');
    const seen = kidHome.data.routines.find((r) => r.id === routineId);
    assert.ok(!JSON.stringify(seen).includes('front_door') && !JSON.stringify(seen).includes('Front Door'));
    const run = await kid.post(`/api/routines/${routineId}/run`);
    assert.deepEqual([run.data.done, run.data.total], [2, 3]);
    const home = await admin.get('/api/home');
    const state = (id) => home.data.entities.find((e) => e.id === id).state;
    assert.deepEqual([state('light.kitchen_ceiling'), state('lock.front_door')], ['off', 'unlocked']);
  });

  test('the schedule fires once in its minute on the right days only', async () => {
    await admin.post('/api/entities/lock.front_door/service', { service: 'unlock' });
    const monday9pm = new Date(2026, 0, 5, 21, 0, 10);
    assert.equal(monday9pm.getDay(), 1);
    assert.equal((await t.app.routines.tick(new Date(2026, 0, 5, 20, 59, 50))).length, 0);
    assert.equal((await t.app.routines.tick(monday9pm)).length, 1);
    assert.equal((await t.app.routines.tick(new Date(2026, 0, 5, 21, 0, 40))).length, 0, 'no double run');
    assert.equal((await t.app.routines.tick(new Date(2026, 0, 10, 21, 0, 0))).length, 0, 'Saturday is not scheduled');
    const home = await admin.get('/api/home');
    assert.equal(home.data.entities.find((e) => e.id === 'lock.front_door').state, 'locked');
    const log = await admin.get('/api/activity');
    assert.ok(log.data.items.some((i) => i.userName === 'Schedule' && i.summary === 'ran Bedtime'));
  });

  test('routines can be edited and deleted', async () => {
    const edited = await admin.patch(`/api/routines/${routineId}`, { name: 'Lights out', schedule: null });
    assert.deepEqual([edited.data.routine.name, edited.data.routine.schedule], ['Lights out', null]);
    assert.equal((await kid.del(`/api/routines/${routineId}`)).status, 403);
    assert.equal((await admin.del(`/api/routines/${routineId}`)).status, 200);
    assert.equal((await admin.get('/api/home')).data.routines.length, 0);
  });
});

test('schedule times follow the home time zone, including across midnight', () => {
  const instant = new Date('2026-01-06T03:30:00Z'); // Tuesday 03:30 UTC
  assert.deepEqual(wallClock(instant, 'America/Chicago'), { hhmm: '21:30', day: 1, date: '2026-01-05' });
  assert.deepEqual(wallClock(instant, 'UTC'), { hhmm: '03:30', day: 2, date: '2026-01-06' });
  assert.deepEqual(wallClock(new Date('2026-01-06T06:00:00Z'), 'America/Chicago'), { hhmm: '00:00', day: 2, date: '2026-01-06' });
  assert.equal(wallClock(instant, 'Not/AZone').hhmm.length, 5, 'unknown zones fall back instead of failing');
});
