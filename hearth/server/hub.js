// The hub joins three things: live device state from the provider, the
// household's own customizations (names, rooms, hidden devices), and each
// person's permissions. It also fans live updates out to open browsers.
import { CLIENT_ATTRS, categoryOf, domainOf, isSupported } from './domains.js';
import { accessLevel } from './perms.js';

export class Hub {
  provider = null;
  #store;
  #clients = new Set();
  #entityMeta = new Map();
  #roomMeta = new Map();
  #heartbeat;

  constructor(store) {
    this.#store = store;
    this.reloadMeta();
    this.#heartbeat = setInterval(() => {
      for (const c of this.#clients) c.res.write(': ping\n\n');
    }, 25_000);
    this.#heartbeat.unref();
  }

  close() {
    clearInterval(this.#heartbeat);
    this.provider?.stop();
    for (const c of this.#clients) c.res.end();
    this.#clients.clear();
  }

  async setProvider(provider) {
    this.provider?.stop();
    this.provider = provider;
    provider.on('state', (id, state) => this.#onState(id, state));
    provider.on('registry', () => this.broadcast('refresh'));
    provider.on('status', () => this.broadcast('refresh'));
    await provider.start();
    this.broadcast('refresh');
  }

  reloadMeta() {
    this.#entityMeta = new Map(this.#store.listEntityMeta().map((m) => [m.entityId, m]));
    this.#roomMeta = new Map(this.#store.listRoomMeta().map((m) => [m.id, m]));
  }

  get connection() {
    const p = this.provider;
    return { mode: p?.mode ?? 'none', connected: !!p?.status.connected, error: p?.status.error ?? null };
  }

  // --- rooms ---------------------------------------------------------------
  /** Every room: the provider's areas plus custom rooms, with overrides applied. */
  rooms({ includeHidden = false } = {}) {
    const out = [];
    const seen = new Set();
    const add = (id, baseName, custom) => {
      const meta = this.#roomMeta.get(id);
      seen.add(id);
      if (meta?.hidden && !includeHidden) return;
      out.push({
        id, name: meta?.name || baseName, icon: meta?.icon ?? null,
        sort: meta?.sort ?? null, hidden: !!meta?.hidden, custom,
      });
    };
    for (const area of this.provider?.areas ?? []) add(area.id, area.name, false);
    for (const meta of this.#roomMeta.values()) {
      if (meta.custom && !seen.has(meta.id)) add(meta.id, meta.name ?? 'Room', true);
    }
    // Rooms the admin has ordered come first, in that order; the rest follow by name.
    return out.sort((a, b) => {
      if (a.sort != null && b.sort != null) return a.sort - b.sort;
      if (a.sort != null) return -1;
      if (b.sort != null) return 1;
      return a.name.localeCompare(b.name);
    });
  }

  #roomIds() {
    const ids = new Set((this.provider?.areas ?? []).map((a) => a.id));
    for (const meta of this.#roomMeta.values()) if (meta.custom) ids.add(meta.id);
    return ids;
  }

  // --- entities ------------------------------------------------------------
  #normalize(id, state, roomIds, hiddenRooms) {
    const attributes = state.attributes ?? {};
    if (!isSupported(id, attributes)) return null;
    const info = this.provider.entityInfo.get(id);
    if (info?.hidden || info?.diagnostic) return null;

    const meta = this.#entityMeta.get(id);
    let room = meta?.roomId ?? this.provider.entityAreas.get(id) ?? null;
    if (room && !roomIds.has(room)) room = null;

    const attrs = {};
    for (const key of CLIENT_ATTRS) if (attributes[key] != null) attrs[key] = attributes[key];

    return {
      id, domain: domainOf(id), category: categoryOf(id, attributes),
      name: meta?.name || attributes.friendly_name || id,
      icon: meta?.icon ?? null, room,
      hidden: !!meta?.hidden || (room != null && hiddenRooms.has(room)),
      state: state.state, attrs, lastChanged: state.last_changed ?? null,
    };
  }

  #context() {
    const hiddenRooms = new Set([...this.#roomMeta.values()].filter((m) => m.hidden).map((m) => m.id));
    return { roomIds: this.#roomIds(), hiddenRooms };
  }

  /** One normalized entity, or null if the app does not show it. */
  entity(id) {
    const state = this.provider?.states.get(id);
    if (!state) return null;
    const { roomIds, hiddenRooms } = this.#context();
    return this.#normalize(id, state, roomIds, hiddenRooms);
  }

  /** All entities the app supports, including ones hidden by the admin. */
  allEntities() {
    if (!this.provider) return [];
    const { roomIds, hiddenRooms } = this.#context();
    const out = [];
    for (const [id, state] of this.provider.states) {
      const entity = this.#normalize(id, state, roomIds, hiddenRooms);
      if (entity) out.push(entity);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** What one person sees: visible entities, each tagged with whether they can control it. */
  entitiesFor(perms) {
    const out = [];
    for (const entity of this.allEntities()) {
      const view = this.#forPerms(entity, perms);
      if (view) out.push(view);
    }
    return out;
  }

  #forPerms(entity, perms) {
    if (!entity || entity.hidden) return null;
    const level = accessLevel(perms, entity);
    if (level === 'none') return null;
    const { hidden, ...rest } = entity;
    return { ...rest, control: level === 'control' };
  }

  roomsFor(perms) {
    const rooms = this.rooms();
    if (perms.admin || perms.rooms === 'all') return rooms;
    return rooms.filter((r) => perms.rooms.includes(r.id));
  }

  // --- live updates --------------------------------------------------------
  /** Registers a Server-Sent Events response. `getPerms` returns null once the person loses access. */
  addClient(res, getPerms) {
    const client = { res, getPerms, perms: getPerms() };
    this.#clients.add(client);
    res.on('close', () => this.#clients.delete(client));
    this.#write(client, 'hello', {});
  }

  /** Re-reads each connected person's permissions (after a role or account change). */
  refreshClients() {
    for (const client of this.#clients) {
      client.perms = client.getPerms();
      if (!client.perms) {
        this.#write(client, 'signedout', {});
        client.res.end();
        this.#clients.delete(client);
      }
    }
    this.broadcast('refresh');
  }

  #write(client, event, data) {
    client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  broadcast(event, data = {}) {
    for (const client of this.#clients) this.#write(client, event, data);
  }

  #onState(id, state) {
    if (!this.#clients.size) return;
    const entity = state ? this.entity(id) : null;
    for (const client of this.#clients) {
      const view = entity && client.perms ? this.#forPerms(entity, client.perms) : null;
      if (view) this.#write(client, 'entity', view);
      else if (!state) this.#write(client, 'remove', { id });
    }
  }
}
