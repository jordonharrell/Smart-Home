// Passwords, sessions and login throttling.
import { scrypt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
export const SESSION_TTL = 60 * 24 * 60 * 60 * 1000; // 60 days, sliding
export const COOKIE = 'hearth_session';

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [scheme, saltHex, keyHex] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = await scryptAsync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(actual, expected);
}

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

export function validateCredentials({ username, password, name }) {
  if (typeof name !== 'string' || !name.trim() || name.length > 40) return 'Enter a name (up to 40 characters).';
  if (typeof username !== 'string' || !/^[a-zA-Z0-9._-]{2,30}$/.test(username)) {
    return 'Username must be 2–30 letters, numbers, dots, dashes or underscores.';
  }
  return validatePassword(password);
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 200) return 'Password is too long.';
  return null;
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function sessionCookie(token, { secure, clear = false } = {}) {
  const parts = [
    `${COOKIE}=${clear ? '' : token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax',
    `Max-Age=${clear ? 0 : Math.floor(SESSION_TTL / 1000)}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/** Small in-memory limiter: N failures per key within a window locks that key out. */
export class Throttle {
  constructor({ max = 8, windowMs = 10 * 60 * 1000 } = {}) {
    this.max = max; this.windowMs = windowMs; this.hits = new Map();
  }
  #recent(key) {
    const cutoff = Date.now() - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length) this.hits.set(key, list); else this.hits.delete(key);
    return list;
  }
  blocked(key) { return this.#recent(key).length >= this.max; }
  fail(key) { this.hits.set(key, [...this.#recent(key), Date.now()]); }
  reset(key) { this.hits.delete(key); }
}
