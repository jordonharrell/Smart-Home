import { createApp } from '../server/app.js';

/** Starts an app on a random port and returns helpers for talking to it. */
export async function startApp(options = {}) {
  const app = await createApp({ dataDir: ':memory:', env: {}, ...options });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  /** A browser-like client that remembers its session cookie. */
  function client() {
    let cookie = '';
    const call = async (method, path, body, headers = {}) => {
      const res = await fetch(base + path, {
        method,
        headers: {
          ...(cookie ? { Cookie: cookie } : {}),
          ...(method !== 'GET' ? { 'Content-Type': 'application/json', 'X-Requested-With': 'hearth' } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const type = res.headers.get('content-type') ?? '';
      const data = type.includes('json') ? await res.json() : await res.text();
      return { status: res.status, data, headers: res.headers };
    };
    return {
      get: (path) => call('GET', path),
      post: (path, body = {}, headers) => call('POST', path, body, headers),
      patch: (path, body = {}) => call('PATCH', path, body),
      put: (path, body = {}) => call('PUT', path, body),
      del: (path) => call('DELETE', path, {}),
      raw: call,
      get cookie() { return cookie; },
    };
  }

  /** Sets up the home and returns a signed-in admin client. */
  async function setup() {
    const admin = client();
    const res = await admin.post('/api/setup', {
      householdName: 'Test Home', name: 'Pat', username: 'pat', password: 'correct-horse',
    });
    if (res.status !== 200) throw new Error(`setup failed: ${JSON.stringify(res.data)}`);
    return admin;
  }

  /** Creates a person with the given role and returns their signed-in client. */
  async function addPerson(admin, username, roleId) {
    const made = await admin.post('/api/admin/users', { name: username, username, password: 'password-123', roleId });
    if (made.status !== 200) throw new Error(`addPerson failed: ${JSON.stringify(made.data)}`);
    const person = client();
    await person.post('/api/login', { username, password: 'password-123' });
    return person;
  }

  return { app, base, client, setup, addPerson, close: () => app.close() };
}

export const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('Timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 20));
  }
};
