// SQLite storage (Node's built-in driver; no native build step needed).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { DEFAULT_ROLES } from './perms.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, builtin INTEGER NOT NULL DEFAULT 0,
  perms TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
  pass_hash TEXT NOT NULL, role_id TEXT NOT NULL REFERENCES roles(id),
  color TEXT NOT NULL DEFAULT '#e8833a', prefs TEXT NOT NULL DEFAULT '{}',
  disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS invites (
  token TEXT PRIMARY KEY, role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY, name TEXT, icon TEXT, sort INTEGER, hidden INTEGER NOT NULL DEFAULT 0,
  custom INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS entity_meta (
  entity_id TEXT PRIMARY KEY, name TEXT, icon TEXT, room_id TEXT, hidden INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS routines (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL DEFAULT 'sparkles',
  color TEXT NOT NULL DEFAULT '#e8833a', actions TEXT NOT NULL DEFAULT '[]',
  schedule TEXT, sort INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, user_id TEXT, user_name TEXT NOT NULL,
  kind TEXT NOT NULL, entity_id TEXT, summary TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS activity_ts ON activity(ts DESC);
`;

export const newId = (prefix = '') => prefix + randomBytes(8).toString('hex');

export function openDb(dataDir) {
  let db;
  if (dataDir === ':memory:') {
    db = new DatabaseSync(':memory:');
  } else {
    mkdirSync(dataDir, { recursive: true });
    db = new DatabaseSync(join(dataDir, 'hearth.db'));
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);

  const hasRoles = db.prepare('SELECT COUNT(*) AS n FROM roles').get().n > 0;
  if (!hasRoles) {
    const insert = db.prepare('INSERT INTO roles (id, name, builtin, perms, sort) VALUES (?, ?, 1, ?, ?)');
    DEFAULT_ROLES.forEach((r, i) => insert.run(r.id, r.name, JSON.stringify(r.perms), i));
  }
  return new Store(db);
}

const parse = (text, fallback) => {
  try { return text == null ? fallback : JSON.parse(text); } catch { return fallback; }
};

export class Store {
  constructor(db) { this.db = db; }
  close() { this.db.close(); }

  // --- settings -----------------------------------------------------------
  getSetting(key, fallback = null) {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? parse(row.value, fallback) : fallback;
  }
  setSetting(key, value) {
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }

  // --- roles --------------------------------------------------------------
  #role(row) {
    return row && { id: row.id, name: row.name, builtin: !!row.builtin, perms: parse(row.perms, {}) };
  }
  listRoles() {
    return this.db.prepare('SELECT * FROM roles ORDER BY sort, name').all().map((r) => this.#role(r));
  }
  getRole(id) { return this.#role(this.db.prepare('SELECT * FROM roles WHERE id = ?').get(id)); }
  createRole(name, perms) {
    const id = newId('role_');
    const sort = this.db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM roles').get().n;
    this.db.prepare('INSERT INTO roles (id, name, builtin, perms, sort) VALUES (?, ?, 0, ?, ?)')
      .run(id, name, JSON.stringify(perms), sort);
    return this.getRole(id);
  }
  updateRole(id, { name, perms }) {
    if (name != null) this.db.prepare('UPDATE roles SET name = ? WHERE id = ?').run(name, id);
    if (perms != null) this.db.prepare('UPDATE roles SET perms = ? WHERE id = ?').run(JSON.stringify(perms), id);
    return this.getRole(id);
  }
  deleteRole(id) { this.db.prepare('DELETE FROM roles WHERE id = ? AND builtin = 0').run(id); }
  countUsersWithRole(id) {
    return this.db.prepare('SELECT COUNT(*) AS n FROM users WHERE role_id = ?').get(id).n;
  }

  // --- users --------------------------------------------------------------
  #user(row) {
    return row && {
      id: row.id, username: row.username, name: row.name, passHash: row.pass_hash, roleId: row.role_id,
      color: row.color, prefs: parse(row.prefs, {}), disabled: !!row.disabled, createdAt: row.created_at,
    };
  }
  countUsers() { return this.db.prepare('SELECT COUNT(*) AS n FROM users').get().n; }
  listUsers() {
    return this.db.prepare('SELECT * FROM users ORDER BY created_at').all().map((r) => this.#user(r));
  }
  getUser(id) { return this.#user(this.db.prepare('SELECT * FROM users WHERE id = ?').get(id)); }
  getUserByUsername(username) {
    return this.#user(this.db.prepare('SELECT * FROM users WHERE username = ?').get(username));
  }
  createUser({ username, name, passHash, roleId, color }) {
    const id = newId('u_');
    this.db.prepare('INSERT INTO users (id, username, name, pass_hash, role_id, color, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, username, name, passHash, roleId, color ?? '#e8833a', Date.now());
    return this.getUser(id);
  }
  updateUser(id, fields) {
    const map = { name: 'name', passHash: 'pass_hash', roleId: 'role_id', color: 'color', disabled: 'disabled', username: 'username' };
    for (const [key, col] of Object.entries(map)) {
      if (fields[key] === undefined) continue;
      const value = key === 'disabled' ? (fields[key] ? 1 : 0) : fields[key];
      this.db.prepare(`UPDATE users SET ${col} = ? WHERE id = ?`).run(value, id);
    }
    if (fields.prefs !== undefined) {
      this.db.prepare('UPDATE users SET prefs = ? WHERE id = ?').run(JSON.stringify(fields.prefs), id);
    }
    return this.getUser(id);
  }
  deleteUser(id) { this.db.prepare('DELETE FROM users WHERE id = ?').run(id); }
  countActiveAdmins(adminRoleIds) {
    if (!adminRoleIds.length) return 0;
    const marks = adminRoleIds.map(() => '?').join(',');
    return this.db.prepare(`SELECT COUNT(*) AS n FROM users WHERE disabled = 0 AND role_id IN (${marks})`)
      .get(...adminRoleIds).n;
  }

  // --- sessions -----------------------------------------------------------
  createSession(tokenHash, userId, ttlMs) {
    const now = Date.now();
    this.db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(tokenHash, userId, now, now + ttlMs);
  }
  getSession(tokenHash) {
    const row = this.db.prepare('SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?').get(tokenHash, Date.now());
    return row && { userId: row.user_id, expiresAt: row.expires_at };
  }
  touchSession(tokenHash, ttlMs) {
    this.db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() + ttlMs, tokenHash);
  }
  deleteSession(tokenHash) { this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash); }
  deleteUserSessions(userId, exceptTokenHash = '') {
    this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, exceptTokenHash);
  }
  pruneSessions() { this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now()); }

  // --- invites ------------------------------------------------------------
  createInvite({ roleId, label, createdBy, ttlMs }) {
    const token = randomBytes(18).toString('base64url');
    const now = Date.now();
    this.db.prepare('INSERT INTO invites (token, role_id, label, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(token, roleId, label ?? '', createdBy, now, now + ttlMs);
    return this.getInvite(token);
  }
  #invite(row) {
    return row && { token: row.token, roleId: row.role_id, label: row.label, createdAt: row.created_at, expiresAt: row.expires_at };
  }
  getInvite(token) {
    return this.#invite(this.db.prepare('SELECT * FROM invites WHERE token = ? AND expires_at > ?').get(token, Date.now()));
  }
  listInvites() {
    return this.db.prepare('SELECT * FROM invites WHERE expires_at > ? ORDER BY created_at DESC').all(Date.now())
      .map((r) => this.#invite(r));
  }
  deleteInvite(token) { this.db.prepare('DELETE FROM invites WHERE token = ?').run(token); }

  // --- rooms & entity overrides --------------------------------------------
  listRoomMeta() {
    return this.db.prepare('SELECT * FROM rooms').all().map((r) => ({
      id: r.id, name: r.name, icon: r.icon, sort: r.sort, hidden: !!r.hidden, custom: !!r.custom,
    }));
  }
  upsertRoom(id, fields, custom = false) {
    const existing = this.db.prepare('SELECT * FROM rooms WHERE id = ?').get(id);
    if (!existing) {
      this.db.prepare('INSERT INTO rooms (id, name, icon, sort, hidden, custom) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, fields.name ?? null, fields.icon ?? null, fields.sort ?? null, fields.hidden ? 1 : 0, custom ? 1 : 0);
      return;
    }
    const next = {
      name: fields.name !== undefined ? fields.name : existing.name,
      icon: fields.icon !== undefined ? fields.icon : existing.icon,
      sort: fields.sort !== undefined ? fields.sort : existing.sort,
      hidden: fields.hidden !== undefined ? (fields.hidden ? 1 : 0) : existing.hidden,
    };
    this.db.prepare('UPDATE rooms SET name = ?, icon = ?, sort = ?, hidden = ? WHERE id = ?')
      .run(next.name, next.icon, next.sort, next.hidden, id);
  }
  deleteRoom(id) {
    this.db.prepare('DELETE FROM rooms WHERE id = ?').run(id);
    this.db.prepare('UPDATE entity_meta SET room_id = NULL WHERE room_id = ?').run(id);
  }
  listEntityMeta() {
    return this.db.prepare('SELECT * FROM entity_meta').all().map((r) => ({
      entityId: r.entity_id, name: r.name, icon: r.icon, roomId: r.room_id, hidden: !!r.hidden,
    }));
  }
  upsertEntityMeta(entityId, fields) {
    const existing = this.db.prepare('SELECT * FROM entity_meta WHERE entity_id = ?').get(entityId) ?? {};
    const pick = (key, col) => (fields[key] !== undefined ? fields[key] : existing[col] ?? null);
    const hidden = fields.hidden !== undefined ? (fields.hidden ? 1 : 0) : existing.hidden ?? 0;
    this.db.prepare(`INSERT INTO entity_meta (entity_id, name, icon, room_id, hidden) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(entity_id) DO UPDATE SET name = excluded.name, icon = excluded.icon,
      room_id = excluded.room_id, hidden = excluded.hidden`)
      .run(entityId, pick('name', 'name'), pick('icon', 'icon'), pick('roomId', 'room_id'), hidden);
  }

  // --- routines -----------------------------------------------------------
  #routine(row) {
    return row && {
      id: row.id, name: row.name, icon: row.icon, color: row.color,
      actions: parse(row.actions, []), schedule: parse(row.schedule, null), sort: row.sort,
    };
  }
  listRoutines() {
    return this.db.prepare('SELECT * FROM routines ORDER BY sort, created_at').all().map((r) => this.#routine(r));
  }
  getRoutine(id) { return this.#routine(this.db.prepare('SELECT * FROM routines WHERE id = ?').get(id)); }
  createRoutine({ name, icon, color, actions, schedule, createdBy }) {
    const id = newId('rt_');
    const sort = this.db.prepare('SELECT COALESCE(MAX(sort), 0) + 1 AS n FROM routines').get().n;
    this.db.prepare('INSERT INTO routines (id, name, icon, color, actions, schedule, sort, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, name, icon ?? 'sparkles', color ?? '#e8833a', JSON.stringify(actions ?? []),
        schedule ? JSON.stringify(schedule) : null, sort, createdBy ?? null, Date.now());
    return this.getRoutine(id);
  }
  updateRoutine(id, { name, icon, color, actions, schedule }) {
    const cur = this.getRoutine(id);
    if (!cur) return null;
    this.db.prepare('UPDATE routines SET name = ?, icon = ?, color = ?, actions = ?, schedule = ? WHERE id = ?').run(
      name ?? cur.name, icon ?? cur.icon, color ?? cur.color, JSON.stringify(actions ?? cur.actions),
      schedule === undefined ? (cur.schedule ? JSON.stringify(cur.schedule) : null) : (schedule ? JSON.stringify(schedule) : null),
      id,
    );
    return this.getRoutine(id);
  }
  deleteRoutine(id) { this.db.prepare('DELETE FROM routines WHERE id = ?').run(id); }

  // --- activity -----------------------------------------------------------
  logActivity({ userId = null, userName, kind, entityId = null, summary }) {
    this.db.prepare('INSERT INTO activity (ts, user_id, user_name, kind, entity_id, summary) VALUES (?, ?, ?, ?, ?, ?)')
      .run(Date.now(), userId, userName, kind, entityId, summary);
    // Keep the log bounded.
    this.db.prepare('DELETE FROM activity WHERE id <= (SELECT MAX(id) FROM activity) - 5000').run();
  }
  listActivity({ limit = 100, before = null } = {}) {
    const rows = before
      ? this.db.prepare('SELECT * FROM activity WHERE id < ? ORDER BY id DESC LIMIT ?').all(before, limit)
      : this.db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT ?').all(limit);
    return rows.map((r) => ({
      id: r.id, ts: r.ts, userId: r.user_id, userName: r.user_name, kind: r.kind, entityId: r.entity_id, summary: r.summary,
    }));
  }
}
