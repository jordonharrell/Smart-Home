// HTTP API + static file server. No framework: a small router over node:http.
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { openDb, newId } from './db.js';
import { Hub } from './hub.js';
import { Routines, cleanRoutine } from './routines.js';
import {
  COOKIE, SESSION_TTL, Throttle, hashPassword, hashToken, newToken, parseCookies, sessionCookie,
  validateCredentials, validatePassword, verifyPassword,
} from './auth.js';
import { accessLevel, normalizePerms } from './perms.js';
import { CATEGORIES, cleanServiceData, describeAction, domainOf, isAllowedService } from './domains.js';
import { DemoProvider } from './providers/demo.js';
import { HomeAssistantProvider, testConnection } from './providers/homeassistant.js';

const WEB_DIST = resolve(fileURLToPath(new URL('../web/dist', import.meta.url)));
const INVITE_TTL = 7 * 24 * 60 * 60 * 1000;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json',
};
const USER_COLORS = ['#e8833a', '#3a8fe8', '#3ab87a', '#b25ae0', '#e0527a', '#d4a72c', '#2cb5c4', '#7a8794'];

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (message) => new HttpError(400, message);

function sendJson(res, status, body, headers = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(text);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256 * 1024) throw new HttpError(413, 'Request too large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw bad('Invalid request body');
  }
}

const cleanName = (value, what = 'name', max = 40) => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw bad(`Enter a ${what} (up to ${max} characters).`);
  return value.trim();
};
const cleanIcon = (value) => {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !/^[a-z0-9-]{1,40}$/.test(value)) throw bad('Invalid icon');
  return value;
};

/**
 * Builds the app. Options:
 *   dataDir   where the database lives (':memory:' for tests)
 *   env       environment (HA_URL, HA_TOKEN, SUPERVISOR_TOKEN)
 *   provider  force a provider instance (tests)
 */
export async function createApp({ dataDir, env = process.env, provider: forcedProvider = null } = {}) {
  const store = openDb(dataDir);
  const hub = new Hub(store);
  const routines = new Routines(store, hub);
  const loginThrottle = new Throttle();
  const supervisor = !!env.SUPERVISOR_TOKEN;

  // --- connection ----------------------------------------------------------
  function connectionConfig() {
    const saved = store.getSetting('connection');
    if (saved) return saved;
    if (supervisor) return { mode: 'homeassistant', supervisor: true };
    if (env.HA_URL && env.HA_TOKEN) return { mode: 'homeassistant', url: env.HA_URL, token: env.HA_TOKEN };
    return { mode: 'demo' };
  }

  function buildProvider(config) {
    if (config.mode === 'homeassistant') {
      return config.supervisor
        ? new HomeAssistantProvider({ supervisor: true, token: env.SUPERVISOR_TOKEN })
        : new HomeAssistantProvider({ url: config.url, token: config.token });
    }
    return new DemoProvider();
  }

  await hub.setProvider(forcedProvider ?? buildProvider(connectionConfig()));
  routines.startScheduler();

  // --- helpers -------------------------------------------------------------
  const householdName = () => store.getSetting('householdName', 'Our Home');
  const adminRoleIds = () => store.listRoles().filter((r) => r.perms.admin).map((r) => r.id);

  function publicUser(user) {
    const role = store.getRole(user.roleId);
    return {
      id: user.id, username: user.username, name: user.name, color: user.color, prefs: user.prefs,
      role: { id: role.id, name: role.name }, perms: role.perms,
    };
  }

  function authenticate(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (!token) return null;
    const tokenHash = hashToken(token);
    const session = store.getSession(tokenHash);
    if (!session) return null;
    const user = store.getUser(session.userId);
    if (!user || user.disabled) return null;
    // Sliding expiry, refreshed at most about once a day.
    if (session.expiresAt - Date.now() < SESSION_TTL - 24 * 60 * 60 * 1000) store.touchSession(tokenHash, SESSION_TTL);
    const role = store.getRole(user.roleId);
    return { user, perms: role.perms, tokenHash };
  }

  function startSession(req, res, userId) {
    const token = newToken();
    store.createSession(hashToken(token), userId, SESSION_TTL);
    res.setHeader('Set-Cookie', sessionCookie(token, { secure: req.headers['x-forwarded-proto'] === 'https' }));
  }

  function log(ctx, kind, summary, entityId = null) {
    store.logActivity({ userId: ctx.user.id, userName: ctx.user.name, kind, entityId, summary });
    hub.broadcast('activity');
  }

  async function createAccount({ name, username, password, roleId }) {
    const problem = validateCredentials({ name, username, password });
    if (problem) throw bad(problem);
    if (store.getUserByUsername(username)) throw bad('That username is taken. Try another.');
    if (!store.getRole(roleId)) throw bad('That role no longer exists.');
    const color = USER_COLORS[store.countUsers() % USER_COLORS.length];
    return store.createUser({ username, name: name.trim(), passHash: await hashPassword(password), roleId, color });
  }

  // Each routine as one person sees it. Actions on devices they cannot control
  // are marked, devices they cannot see are not named, and routines they could
  // not use at all are left out.
  function routinesFor(perms) {
    const out = [];
    for (const routine of store.listRoutines()) {
      const actions = routines.describe(routine).map((action) => {
        const entity = hub.entity(action.entityId);
        const level = entity ? accessLevel(perms, entity) : 'none';
        if (level === 'none' && !perms.manageRoutines) {
          return { entityId: null, service: null, data: {}, name: 'A device you cannot access', summary: '', allowed: false };
        }
        return { ...action, allowed: level === 'control' };
      });
      if (perms.manageRoutines || actions.some((a) => a.allowed)) out.push({ ...routine, actions });
    }
    return out;
  }

  function homePayload(ctx) {
    const { perms } = ctx;
    return {
      household: householdName(),
      connection: hub.connection,
      temperatureUnit: hub.provider.config.temperatureUnit,
      timeZone: hub.provider.config.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone,
      categories: CATEGORIES,
      rooms: hub.roomsFor(perms),
      entities: hub.entitiesFor(perms),
      routines: routinesFor(perms),
      me: publicUser(ctx.user),
    };
  }

  // --- routes --------------------------------------------------------------
  const routes = [];
  const route = (method, path, access, handler) => {
    const keys = [];
    const pattern = new RegExp(`^${path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
    routes.push({ method, pattern, keys, access, handler });
  };

  // Public ------------------------------------------------------------------
  route('GET', '/api/bootstrap', 'public', (ctx) => ({
    setupNeeded: store.countUsers() === 0,
    household: householdName(),
    supervisor,
    me: ctx.user ? publicUser(ctx.user) : null,
  }));

  route('POST', '/api/setup', 'public', async (ctx) => {
    if (store.countUsers() > 0) throw new HttpError(403, 'This home is already set up. Sign in instead.');
    const { householdName: household, name, username, password } = ctx.body;
    const cleanHousehold = cleanName(household, 'home name');
    const user = await createAccount({ name, username, password, roleId: 'admin' });
    store.setSetting('householdName', cleanHousehold);
    startSession(ctx.req, ctx.res, user.id);
    store.logActivity({ userId: user.id, userName: user.name, kind: 'family', summary: `set up ${cleanHousehold}` });
    return { me: publicUser(user) };
  });

  route('POST', '/api/login', 'public', async (ctx) => {
    const { username, password } = ctx.body;
    if (typeof username !== 'string' || typeof password !== 'string') throw bad('Enter your username and password.');
    const key = `${ctx.req.socket.remoteAddress}|${username.toLowerCase()}`;
    if (loginThrottle.blocked(key)) throw new HttpError(429, 'Too many attempts. Wait a few minutes and try again.');
    const user = store.getUserByUsername(username);
    const ok = user && !user.disabled && await verifyPassword(password, user.passHash);
    if (!ok) {
      loginThrottle.fail(key);
      throw new HttpError(401, 'Wrong username or password.');
    }
    loginThrottle.reset(key);
    startSession(ctx.req, ctx.res, user.id);
    return { me: publicUser(user) };
  });

  route('POST', '/api/logout', 'public', (ctx) => {
    if (ctx.tokenHash) {
      store.deleteSession(ctx.tokenHash);
      hub.refreshClients();
    }
    ctx.res.setHeader('Set-Cookie', sessionCookie('', { clear: true }));
    return { ok: true };
  });

  route('GET', '/api/invites/:token', 'public', (ctx) => {
    const invite = store.getInvite(ctx.params.token);
    if (!invite) throw new HttpError(404, 'This invite link has expired or was already used. Ask for a new one.');
    return { household: householdName(), label: invite.label, roleName: store.getRole(invite.roleId)?.name ?? '' };
  });

  route('POST', '/api/invites/:token/accept', 'public', async (ctx) => {
    const invite = store.getInvite(ctx.params.token);
    if (!invite) throw new HttpError(404, 'This invite link has expired or was already used. Ask for a new one.');
    const user = await createAccount({ ...ctx.body, roleId: invite.roleId });
    store.deleteInvite(invite.token);
    startSession(ctx.req, ctx.res, user.id);
    store.logActivity({ userId: user.id, userName: user.name, kind: 'family', summary: 'joined the home' });
    hub.broadcast('activity');
    return { me: publicUser(user) };
  });

  // Signed-in ---------------------------------------------------------------
  route('GET', '/api/home', 'user', (ctx) => homePayload(ctx));

  route('PATCH', '/api/me', 'user', async (ctx) => {
    const { name, color, prefs, currentPassword, newPassword } = ctx.body;
    const fields = {};
    if (name !== undefined) fields.name = cleanName(name);
    if (color !== undefined) {
      if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw bad('Invalid color');
      fields.color = color;
    }
    if (prefs !== undefined) {
      if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs) || JSON.stringify(prefs).length > 20_000) throw bad('Invalid preferences');
      fields.prefs = prefs;
    }
    if (newPassword !== undefined) {
      if (!await verifyPassword(String(currentPassword ?? ''), ctx.user.passHash)) throw bad('Your current password is not right.');
      const problem = validatePassword(newPassword);
      if (problem) throw bad(problem);
      fields.passHash = await hashPassword(newPassword);
      store.deleteUserSessions(ctx.user.id, ctx.tokenHash); // sign out other devices
    }
    const me = publicUser(store.updateUser(ctx.user.id, fields));
    if (fields.passHash) hub.refreshClients();
    return { me };
  });

  route('POST', '/api/entities/:id/service', 'user', async (ctx) => {
    const { service, data } = ctx.body;
    const entity = hub.entity(ctx.params.id);
    if (!entity || entity.hidden || accessLevel(ctx.perms, entity) === 'none') throw new HttpError(404, 'Device not found.');
    if (accessLevel(ctx.perms, entity) !== 'control') throw new HttpError(403, `You don't have permission to control ${entity.name}.`);
    if (typeof service !== 'string' || !isAllowedService(entity.id, service)) throw bad('That action is not supported for this device.');
    let serviceData;
    try { serviceData = cleanServiceData(data); } catch (err) { throw bad(err.message); }
    if (!hub.connection.connected) throw new HttpError(503, 'Your home is offline right now. Try again in a moment.');
    try {
      await hub.provider.callService(entity.domain, service, serviceData, entity.id);
    } catch (err) {
      throw new HttpError(502, `${entity.name} didn't respond: ${err.message}`);
    }
    // Never write an alarm code to the log.
    const { code, ...loggable } = serviceData;
    log(ctx, 'device', `${describeAction(service, loggable)} ${entity.name}`, entity.id);
    return { ok: true };
  });

  route('GET', '/api/camera/:id/snapshot', 'user', async (ctx) => {
    const entity = hub.entity(ctx.params.id);
    if (!entity || entity.hidden || entity.domain !== 'camera' || accessLevel(ctx.perms, entity) === 'none') {
      throw new HttpError(404, 'Camera not found.');
    }
    let shot;
    try { shot = await hub.provider.cameraSnapshot(entity.id); } catch { throw new HttpError(502, 'Camera is not responding.'); }
    ctx.res.writeHead(200, { 'Content-Type': shot.contentType, 'Cache-Control': 'no-store', 'Content-Length': shot.body.length });
    ctx.res.end(shot.body);
    return undefined;
  });

  route('GET', '/api/events', 'user', (ctx) => {
    ctx.res.writeHead(200, {
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    });
    const userId = ctx.user.id;
    const { tokenHash } = ctx;
    // The stream ends as soon as the session or the account does.
    hub.addClient(ctx.res, () => {
      const user = store.getSession(tokenHash) && store.getUser(userId);
      return user && !user.disabled ? store.getRole(user.roleId).perms : null;
    });
    return undefined;
  });

  route('GET', '/api/activity', 'user', (ctx) => {
    if (!ctx.perms.viewActivity) throw new HttpError(403, "You don't have permission to see activity.");
    const before = Number(ctx.query.get('before')) || null;
    return { items: store.listActivity({ limit: 60, before }) };
  });

  // Routines ----------------------------------------------------------------
  const requireRoutineManager = (ctx) => {
    if (!ctx.perms.manageRoutines) throw new HttpError(403, "You don't have permission to change routines.");
  };
  const clean = (fn) => { try { return fn(); } catch (err) { throw err instanceof HttpError ? err : bad(err.message); } };
  // People can only put devices they can control into a routine.
  const checkRoutineAccess = (ctx, actions = []) => {
    for (const action of actions) {
      const entity = hub.entity(action.entityId);
      if (!entity || accessLevel(ctx.perms, entity) !== 'control') throw new HttpError(403, 'A routine can only include devices you can control.');
    }
  };

  route('POST', '/api/routines', 'user', (ctx) => {
    requireRoutineManager(ctx);
    const input = clean(() => cleanRoutine(ctx.body));
    checkRoutineAccess(ctx, input.actions);
    const routine = store.createRoutine({ ...input, createdBy: ctx.user.id });
    log(ctx, 'routine', `created routine ${routine.name}`);
    hub.broadcast('refresh');
    return { routine };
  });

  route('PATCH', '/api/routines/:id', 'user', (ctx) => {
    requireRoutineManager(ctx);
    if (!store.getRoutine(ctx.params.id)) throw new HttpError(404, 'Routine not found.');
    const input = clean(() => cleanRoutine(ctx.body, { partial: true }));
    checkRoutineAccess(ctx, input.actions);
    const routine = store.updateRoutine(ctx.params.id, input);
    hub.broadcast('refresh');
    return { routine };
  });

  route('DELETE', '/api/routines/:id', 'user', (ctx) => {
    requireRoutineManager(ctx);
    const routine = store.getRoutine(ctx.params.id);
    if (!routine) throw new HttpError(404, 'Routine not found.');
    store.deleteRoutine(routine.id);
    log(ctx, 'routine', `deleted routine ${routine.name}`);
    hub.broadcast('refresh');
    return { ok: true };
  });

  route('POST', '/api/routines/:id/run', 'user', async (ctx) => {
    const routine = store.getRoutine(ctx.params.id);
    if (!routine) throw new HttpError(404, 'Routine not found.');
    if (!hub.connection.connected) throw new HttpError(503, 'Your home is offline right now. Try again in a moment.');
    const result = await routines.run(routine, { id: ctx.user.id, name: ctx.user.name, perms: ctx.perms });
    hub.broadcast('activity');
    return result;
  });

  // Admin: family -----------------------------------------------------------
  const familyUser = (u) => ({
    id: u.id, username: u.username, name: u.name, color: u.color, roleId: u.roleId, disabled: u.disabled, createdAt: u.createdAt,
  });

  route('GET', '/api/admin/family', 'admin', () => ({
    users: store.listUsers().map(familyUser),
    roles: store.listRoles(),
    invites: store.listInvites(),
  }));

  route('POST', '/api/admin/users', 'admin', async (ctx) => {
    const user = await createAccount(ctx.body);
    log(ctx, 'family', `added ${user.name}`);
    return { user: familyUser(user) };
  });

  route('PATCH', '/api/admin/users/:id', 'admin', async (ctx) => {
    const target = store.getUser(ctx.params.id);
    if (!target) throw new HttpError(404, 'Person not found.');
    const { name, roleId, disabled, password } = ctx.body;
    const fields = {};
    if (name !== undefined) fields.name = cleanName(name);
    if (roleId !== undefined) {
      if (!store.getRole(roleId)) throw bad('That role no longer exists.');
      fields.roleId = roleId;
    }
    if (disabled !== undefined) fields.disabled = !!disabled;
    if (password !== undefined) {
      const problem = validatePassword(password);
      if (problem) throw bad(problem);
      fields.passHash = await hashPassword(password);
    }
    // Never leave the home without an active admin.
    const admins = adminRoleIds();
    const wasAdmin = admins.includes(target.roleId) && !target.disabled;
    const staysAdmin = admins.includes(fields.roleId ?? target.roleId) && !(fields.disabled ?? target.disabled);
    if (wasAdmin && !staysAdmin && store.countActiveAdmins(admins) <= 1) {
      throw bad('This is the only admin. Make someone else an admin first.');
    }
    const updated = store.updateUser(target.id, fields);
    if (fields.disabled || fields.passHash) store.deleteUserSessions(target.id, target.id === ctx.user.id ? ctx.tokenHash : '');
    if (fields.roleId && fields.roleId !== target.roleId) log(ctx, 'family', `changed ${updated.name}'s role to ${store.getRole(fields.roleId).name}`);
    hub.refreshClients();
    return { user: familyUser(updated) };
  });

  route('DELETE', '/api/admin/users/:id', 'admin', (ctx) => {
    const target = store.getUser(ctx.params.id);
    if (!target) throw new HttpError(404, 'Person not found.');
    if (target.id === ctx.user.id) throw bad("You can't remove yourself.");
    const admins = adminRoleIds();
    if (admins.includes(target.roleId) && !target.disabled && store.countActiveAdmins(admins) <= 1) {
      throw bad('This is the only admin. Make someone else an admin first.');
    }
    store.deleteUser(target.id);
    log(ctx, 'family', `removed ${target.name}`);
    hub.refreshClients();
    return { ok: true };
  });

  route('POST', '/api/admin/roles', 'admin', (ctx) => {
    const name = cleanName(ctx.body.name, 'role name', 30);
    const perms = clean(() => normalizePerms(ctx.body.perms));
    return { role: store.createRole(name, perms) };
  });

  route('PATCH', '/api/admin/roles/:id', 'admin', (ctx) => {
    const role = store.getRole(ctx.params.id);
    if (!role) throw new HttpError(404, 'Role not found.');
    const fields = {};
    if (ctx.body.name !== undefined) fields.name = cleanName(ctx.body.name, 'role name', 30);
    if (ctx.body.perms !== undefined) {
      fields.perms = clean(() => normalizePerms(ctx.body.perms));
      // The built-in Admin role stays an admin, and the last admin role with people in it cannot be demoted.
      if (role.perms.admin && !fields.perms.admin) {
        if (role.id === 'admin') throw bad('The Admin role always has full access.');
        const others = adminRoleIds().filter((id) => id !== role.id);
        if (store.countActiveAdmins(others) === 0) throw bad('At least one person must stay an admin.');
      }
    }
    const updated = store.updateRole(role.id, fields);
    log(ctx, 'family', `updated the ${updated.name} role`);
    hub.refreshClients();
    return { role: updated };
  });

  route('DELETE', '/api/admin/roles/:id', 'admin', (ctx) => {
    const role = store.getRole(ctx.params.id);
    if (!role) throw new HttpError(404, 'Role not found.');
    if (role.builtin) throw bad('Built-in roles cannot be deleted, but you can edit them.');
    if (store.countUsersWithRole(role.id) > 0) throw bad('Move everyone out of this role before deleting it.');
    store.deleteRole(role.id);
    return { ok: true };
  });

  route('POST', '/api/admin/invites', 'admin', (ctx) => {
    const { roleId, label } = ctx.body;
    if (!store.getRole(roleId)) throw bad('Pick a role for the invite.');
    if (label !== undefined && (typeof label !== 'string' || label.length > 40)) throw bad('Invalid label');
    return { invite: store.createInvite({ roleId, label: label?.trim(), createdBy: ctx.user.id, ttlMs: INVITE_TTL }) };
  });

  route('DELETE', '/api/admin/invites/:token', 'admin', (ctx) => {
    store.deleteInvite(ctx.params.token);
    return { ok: true };
  });

  // Admin: devices & rooms --------------------------------------------------
  route('GET', '/api/admin/devices', 'admin', () => ({
    entities: hub.allEntities(),
    rooms: hub.rooms({ includeHidden: true }),
  }));

  route('PATCH', '/api/admin/devices/:id', 'admin', (ctx) => {
    if (!hub.entity(ctx.params.id)) throw new HttpError(404, 'Device not found.');
    const { name, icon, roomId, hidden } = ctx.body;
    const fields = {};
    if (name !== undefined) fields.name = name === null || name === '' ? null : cleanName(name, 'device name', 60);
    if (icon !== undefined) fields.icon = cleanIcon(icon);
    if (roomId !== undefined) {
      if (roomId !== null && !hub.rooms({ includeHidden: true }).some((r) => r.id === roomId)) throw bad('That room no longer exists.');
      fields.roomId = roomId;
    }
    if (hidden !== undefined) fields.hidden = !!hidden;
    store.upsertEntityMeta(ctx.params.id, fields);
    hub.reloadMeta();
    hub.broadcast('refresh');
    return { entity: hub.entity(ctx.params.id) };
  });

  route('POST', '/api/admin/rooms', 'admin', (ctx) => {
    const id = newId('room_');
    store.upsertRoom(id, { name: cleanName(ctx.body.name, 'room name'), icon: cleanIcon(ctx.body.icon ?? null) }, true);
    hub.reloadMeta();
    hub.broadcast('refresh');
    return { room: hub.rooms({ includeHidden: true }).find((r) => r.id === id) };
  });

  route('PUT', '/api/admin/rooms/order', 'admin', (ctx) => {
    const known = new Set(hub.rooms({ includeHidden: true }).map((r) => r.id));
    if (!Array.isArray(ctx.body.ids) || !ctx.body.ids.every((id) => known.has(id))) throw bad('Invalid room order');
    ctx.body.ids.forEach((id, i) => store.upsertRoom(id, { sort: i }));
    hub.reloadMeta();
    hub.broadcast('refresh');
    return { ok: true };
  });

  route('PATCH', '/api/admin/rooms/:id', 'admin', (ctx) => {
    const room = hub.rooms({ includeHidden: true }).find((r) => r.id === ctx.params.id);
    if (!room) throw new HttpError(404, 'Room not found.');
    const { name, icon, hidden } = ctx.body;
    const fields = {};
    if (name !== undefined) fields.name = name === null || name === '' ? null : cleanName(name, 'room name');
    if (room.custom && fields.name === null) throw bad('Enter a room name (up to 40 characters).');
    if (icon !== undefined) fields.icon = cleanIcon(icon);
    if (hidden !== undefined) fields.hidden = !!hidden;
    store.upsertRoom(room.id, fields, room.custom);
    hub.reloadMeta();
    hub.broadcast('refresh');
    return { room: hub.rooms({ includeHidden: true }).find((r) => r.id === room.id) };
  });

  route('DELETE', '/api/admin/rooms/:id', 'admin', (ctx) => {
    const room = hub.rooms({ includeHidden: true }).find((r) => r.id === ctx.params.id);
    if (!room) throw new HttpError(404, 'Room not found.');
    if (!room.custom) throw bad('This room comes from Home Assistant. You can hide it here, or delete it in Home Assistant.');
    store.deleteRoom(room.id);
    hub.reloadMeta();
    hub.broadcast('refresh');
    return { ok: true };
  });

  // Admin: household & connection --------------------------------------------
  route('PATCH', '/api/admin/household', 'admin', (ctx) => {
    store.setSetting('householdName', cleanName(ctx.body.name, 'home name'));
    hub.broadcast('refresh');
    return { household: householdName() };
  });

  route('GET', '/api/admin/connection', 'admin', () => {
    const config = connectionConfig();
    return {
      mode: config.mode, url: config.url ?? '', hasToken: !!config.token, supervisor,
      usingSupervisor: !!config.supervisor, status: hub.connection,
    };
  });

  const connectionInput = (body) => {
    const saved = connectionConfig();
    if (body.supervisor) {
      if (!supervisor) throw bad('This only works when running as a Home Assistant add-on.');
      return { mode: 'homeassistant', supervisor: true };
    }
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    // An empty token means "keep the one already saved".
    const token = typeof body.token === 'string' && body.token.trim() ? body.token.trim() : saved.token;
    return { mode: 'homeassistant', url, token };
  };

  route('POST', '/api/admin/connection/test', 'admin', async (ctx) => {
    const input = connectionInput(ctx.body);
    return testConnection(input.supervisor ? { supervisor: true, token: env.SUPERVISOR_TOKEN } : input);
  });

  route('PUT', '/api/admin/connection', 'admin', async (ctx) => {
    let config;
    if (ctx.body.mode === 'demo') {
      config = { mode: 'demo' };
    } else if (ctx.body.mode === 'homeassistant') {
      config = connectionInput(ctx.body);
      const result = await testConnection(config.supervisor ? { supervisor: true, token: env.SUPERVISOR_TOKEN } : config);
      if (!result.ok) throw bad(result.error);
    } else {
      throw bad('Pick how to connect.');
    }
    store.setSetting('connection', config);
    await hub.setProvider(buildProvider(config));
    // The first sync takes a moment; answer once devices are actually loaded.
    for (let i = 0; i < 80 && !hub.connection.connected; i++) await new Promise((r) => setTimeout(r, 100));
    log(ctx, 'family', config.mode === 'demo' ? 'switched to the demo home' : 'connected Home Assistant');
    return { ok: true, status: hub.connection };
  });

  // --- request handling ----------------------------------------------------
  function serveStatic(req, res, pathname) {
    let decoded = '/';
    try { decoded = decodeURIComponent(pathname); } catch { /* malformed escape: fall through to the app shell */ }
    let file = normalize(join(WEB_DIST, decoded));
    if (file !== WEB_DIST && !file.startsWith(WEB_DIST + sep)) file = WEB_DIST;
    const isFile = (p) => existsSync(p) && statSync(p).isFile();
    let spaFallback = false;
    if (!isFile(file)) {
      // Unknown asset paths 404; everything else is a client-side route.
      if (extname(pathname) && !pathname.startsWith('/join/')) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Not found');
      }
      file = join(WEB_DIST, 'index.html');
      spaFallback = true;
      if (!isFile(file)) {
        res.writeHead(503, { 'Content-Type': 'text/plain' });
        return res.end('The web app has not been built yet. Run: npm run build');
      }
    }
    const ext = extname(file);
    const immutable = !spaFallback && pathname.startsWith('/assets/');
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    return createReadStream(file).pipe(res);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'");

    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405);
        return res.end();
      }
      return serveStatic(req, res, url.pathname);
    }

    try {
      let match = null;
      let params = {};
      let pathKnown = false;
      for (const r of routes) {
        const m = r.pattern.exec(url.pathname);
        if (!m) continue;
        pathKnown = true;
        if (r.method !== req.method) continue;
        match = r;
        try {
          params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
        } catch { throw bad('Invalid address'); }
        break;
      }
      if (!match) throw new HttpError(pathKnown ? 405 : 404, 'Not found');

      // Cross-site requests cannot set a custom header without CORS approval,
      // which this server never grants.
      if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'hearth') throw new HttpError(403, 'Bad request origin');

      const auth = authenticate(req);
      const ctx = {
        req, res, params, query: url.searchParams,
        user: auth?.user ?? null, perms: auth?.perms ?? null, tokenHash: auth?.tokenHash ?? null,
        body: req.method === 'GET' ? {} : await readJson(req),
      };
      if (match.access !== 'public' && !ctx.user) throw new HttpError(401, 'Please sign in.');
      if (match.access === 'admin' && !ctx.perms.admin) throw new HttpError(403, 'Only an admin can do that.');

      const result = await match.handler(ctx);
      if (result !== undefined && !res.headersSent) sendJson(res, 200, result);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'Something went wrong on the server.' : err.message });
      else res.end();
    }
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  const pruneTimer = setInterval(() => store.pruneSessions(), 6 * 60 * 60 * 1000);
  pruneTimer.unref();

  return {
    server, store, hub, routines,
    close() {
      clearInterval(pruneTimer);
      routines.stopScheduler();
      hub.close();
      server.closeAllConnections?.();
      server.close();
      store.close();
    },
  };
}
