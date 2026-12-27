// Routines: a named list of device actions that can be run with one tap or on
// a schedule (for example "Bedtime" at 21:00 on school nights).
import { cleanServiceData, describeAction, domainOf, isAllowedService } from './domains.js';
import { accessLevel } from './perms.js';

const ICONS_MAX = 40;

/** Validates routine input from the UI; returns a clean object or throws. */
export function cleanRoutine(input, { partial = false } = {}) {
  const out = {};
  if (input.name !== undefined || !partial) {
    if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 40) throw new Error('Give the routine a name (up to 40 characters).');
    out.name = input.name.trim();
  }
  if (input.icon !== undefined) {
    if (typeof input.icon !== 'string' || input.icon.length > ICONS_MAX) throw new Error('Invalid icon');
    out.icon = input.icon;
  }
  if (input.color !== undefined) {
    if (!/^#[0-9a-fA-F]{6}$/.test(input.color)) throw new Error('Invalid color');
    out.color = input.color;
  }
  if (input.actions !== undefined || !partial) {
    if (!Array.isArray(input.actions) || input.actions.length === 0) throw new Error('Add at least one device action.');
    if (input.actions.length > 60) throw new Error('A routine can have up to 60 actions.');
    out.actions = input.actions.map((a) => {
      if (typeof a?.entityId !== 'string' || !isAllowedService(a.entityId, a.service)) throw new Error('A routine action is not supported.');
      return { entityId: a.entityId, service: a.service, data: cleanServiceData(a.data) };
    });
  }
  if (input.schedule !== undefined) {
    if (input.schedule === null) {
      out.schedule = null;
    } else {
      const { time, days, enabled } = input.schedule;
      if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Pick a time for the schedule.');
      if (!Array.isArray(days) || !days.length || !days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) {
        throw new Error('Pick at least one day for the schedule.');
      }
      out.schedule = { time, days: [...new Set(days)].sort(), enabled: enabled !== false };
    }
  }
  return out;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The wall-clock time in a time zone: { hhmm: '21:00', day: 0-6 (Sunday = 0), date: '2026-01-05' }. */
export function wallClock(now, timeZone) {
  let format;
  try {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || undefined, hourCycle: 'h23', weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return wallClock(now, undefined); // unknown zone name: use the server's
  }
  const p = Object.fromEntries(format.formatToParts(now).map((part) => [part.type, part.value]));
  return { hhmm: `${p.hour}:${p.minute}`, day: WEEKDAYS.indexOf(p.weekday), date: `${p.year}-${p.month}-${p.day}` };
}

export class Routines {
  #store; #hub; #timer = null; #lastRun = new Map();

  constructor(store, hub) {
    this.#store = store;
    this.#hub = hub;
  }

  /**
   * Runs a routine. `actor` is { id, name, perms } for a person, or null for the scheduler.
   * Actions on devices the person may not control are skipped, never silently run.
   */
  async run(routine, actor) {
    const results = await Promise.all(routine.actions.map(async (action) => {
      const entity = this.#hub.entity(action.entityId);
      if (!entity) return { entityId: action.entityId, ok: false, reason: 'Device not found' };
      if (actor && accessLevel(actor.perms, entity) !== 'control') {
        return { entityId: action.entityId, name: entity.name, ok: false, reason: 'Not allowed' };
      }
      try {
        await this.#hub.provider.callService(domainOf(action.entityId), action.service, action.data ?? {}, action.entityId);
        return { entityId: action.entityId, name: entity.name, ok: true };
      } catch (err) {
        return { entityId: action.entityId, name: entity.name, ok: false, reason: err.message };
      }
    }));
    const done = results.filter((r) => r.ok).length;
    const suffix = done === results.length ? '' : ` (${done} of ${results.length} actions)`;
    this.#store.logActivity({
      userId: actor?.id ?? null, userName: actor?.name ?? 'Schedule', kind: 'routine',
      summary: `ran ${routine.name}${suffix}`,
    });
    return { results, done, total: results.length };
  }

  /** Human summary of each action, for display. */
  describe(routine) {
    return routine.actions.map((a) => ({
      ...a, name: this.#hub.entity(a.entityId)?.name ?? a.entityId, summary: describeAction(a.service, a.data),
    }));
  }

  startScheduler() {
    this.#timer = setInterval(() => this.tick(), 20_000);
    this.#timer.unref();
  }

  stopScheduler() { clearInterval(this.#timer); }

  /**
   * Runs any routine whose schedule matches this minute. Times are in the home's
   * time zone (from Home Assistant) when known, otherwise the server's.
   */
  async tick(now = new Date()) {
    const { hhmm, day, date } = wallClock(now, this.#hub.provider?.config.timeZone);
    const stamp = `${date} ${hhmm}`;
    const ran = [];
    for (const routine of this.#store.listRoutines()) {
      const s = routine.schedule;
      if (!s?.enabled || s.time !== hhmm || !s.days.includes(day)) continue;
      if (this.#lastRun.get(routine.id) === stamp) continue;
      this.#lastRun.set(routine.id, stamp);
      if (!this.#hub.connection.connected) {
        this.#store.logActivity({ userName: 'Schedule', kind: 'routine', summary: `could not run ${routine.name}: home is offline` });
        continue;
      }
      ran.push(await this.run(routine, null));
    }
    if (ran.length) this.#hub.broadcast('activity');
    return ran;
  }
}
