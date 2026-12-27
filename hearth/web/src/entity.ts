// Device helpers shared by tiles, the detail sheet, and routines.
import type { Entity, Room } from './types';

const TOGGLE_DOMAINS = new Set(['light', 'switch', 'input_boolean', 'fan', 'humidifier']);

export const isUnavailable = (e: Entity) => e.state === 'unavailable' || e.state === 'unknown';

/** Whether the device is "doing something" (drives the lit-up tile look). */
export function isActive(e: Entity): boolean {
  if (isUnavailable(e)) return false;
  switch (e.domain) {
    case 'lock': return e.state !== 'locked';
    case 'cover': return e.state !== 'closed';
    case 'media_player': return ['playing', 'paused', 'buffering', 'on'].includes(e.state);
    case 'climate': return e.state !== 'off';
    case 'vacuum': return ['cleaning', 'returning'].includes(e.state);
    case 'alarm_control_panel': return e.state !== 'disarmed';
    case 'camera': case 'sensor': case 'scene': case 'script': return false;
    default: return e.state === 'on';
  }
}

export type Tone = 'amber' | 'accent' | 'green' | 'red' | 'blue' | 'violet' | 'none';

/** Color family for an active tile. */
export function tone(e: Entity): Tone {
  if (!isActive(e)) return 'none';
  switch (e.domain) {
    case 'light': return 'amber';
    case 'lock': return 'red';
    case 'cover': return e.category === 'security' ? 'red' : 'blue';
    case 'climate':
      if (e.attrs.hvac_action === 'cooling' || e.state === 'cool') return 'blue';
      return 'amber';
    case 'media_player': return 'violet';
    case 'alarm_control_panel': return 'green';
    case 'binary_sensor': return ['smoke', 'gas', 'carbon_monoxide', 'moisture'].includes(e.attrs.device_class) ? 'red' : 'accent';
    default: return 'accent';
  }
}

const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).replaceAll('_', ' ');
export const round = (n: number | string): number | string => (typeof n === 'number' ? Math.round(n) : n);

export const supportsBrightness = (e: Entity) =>
  (e.attrs.supported_color_modes as string[] | undefined)?.some((m) => m !== 'onoff') ?? false;
export const supportsColorTemp = (e: Entity) =>
  (e.attrs.supported_color_modes as string[] | undefined)?.includes('color_temp') ?? false;
export const supportsColor = (e: Entity) =>
  (e.attrs.supported_color_modes as string[] | undefined)?.some((m) => ['rgb', 'rgbw', 'rgbww', 'hs', 'xy'].includes(m)) ?? false;
export const brightnessPct = (e: Entity) =>
  (typeof e.attrs.brightness === 'number' ? Math.max(1, Math.round((e.attrs.brightness / 255) * 100)) : null);

const BINARY_LABELS: Record<string, [string, string]> = {
  motion: ['Motion', 'Clear'], occupancy: ['Occupied', 'Clear'], presence: ['Home', 'Away'],
  door: ['Open', 'Closed'], window: ['Open', 'Closed'], opening: ['Open', 'Closed'], garage_door: ['Open', 'Closed'],
  smoke: ['Smoke detected', 'Clear'], gas: ['Gas detected', 'Clear'], carbon_monoxide: ['CO detected', 'Clear'],
  moisture: ['Leak detected', 'Dry'], lock: ['Unlocked', 'Locked'], sound: ['Sound', 'Quiet'], vibration: ['Vibration', 'Still'],
};

/** Short status line for a device. */
export function stateLabel(e: Entity): string {
  if (e.state === 'unavailable') return 'Offline';
  if (e.state === 'unknown') return e.domain === 'scene' || e.domain === 'script' ? 'Ready' : 'Unknown';
  const a = e.attrs;
  switch (e.domain) {
    case 'light': {
      if (e.state !== 'on') return 'Off';
      const pct = brightnessPct(e);
      return pct != null && supportsBrightness(e) ? `On · ${pct}%` : 'On';
    }
    case 'fan':
      return e.state === 'on' ? (a.percentage ? `On · ${round(a.percentage)}%` : 'On') : 'Off';
    case 'climate': {
      const now = a.current_temperature != null ? `${round(a.current_temperature)}°` : null;
      if (e.state === 'off') return now ? `Off · ${now} now` : 'Off';
      const action = a.hvac_action && a.hvac_action !== 'idle' && a.hvac_action !== 'off' ? cap(a.hvac_action) : cap(e.state.replace('heat_cool', 'auto'));
      const target = a.temperature != null ? `${round(a.temperature)}°`
        : a.target_temp_low != null && a.target_temp_high != null ? `${round(a.target_temp_low)}–${round(a.target_temp_high)}°` : null;
      return [action, target ? `to ${target}` : null].filter(Boolean).join(' ');
    }
    case 'cover': {
      if (e.state === 'open' && typeof a.current_position === 'number' && a.current_position < 100) return `Open · ${round(a.current_position)}%`;
      return cap(e.state);
    }
    case 'media_player': {
      if (e.state === 'playing' || e.state === 'paused') {
        const what = a.media_title || a.app_name || a.source;
        return what ? `${cap(e.state)} · ${what}` : cap(e.state);
      }
      return cap(e.state);
    }
    case 'sensor': {
      const value = Number(e.state);
      const text = Number.isFinite(value) && e.state.trim() !== '' ? String(Math.round(value * 10) / 10) : e.state;
      return a.unit_of_measurement ? `${text}${/^[°%]/.test(a.unit_of_measurement) ? '' : ' '}${a.unit_of_measurement}` : text;
    }
    case 'binary_sensor': {
      const labels = BINARY_LABELS[a.device_class] ?? ['On', 'Off'];
      return e.state === 'on' ? labels[0] : labels[1];
    }
    case 'scene': case 'script': return 'Tap to run';
    case 'camera': return e.state === 'recording' ? 'Recording' : e.state === 'streaming' ? 'Live' : 'Camera';
    case 'alarm_control_panel': return cap(e.state.replace('armed_', 'armed · '));
    case 'vacuum': return a.battery_level != null ? `${cap(e.state)} · ${a.battery_level}%` : cap(e.state);
    default: return cap(e.state);
  }
}

export interface Action { service: string; data?: Record<string, unknown>; confirm?: string }

/** What a single tap on the tile does, or null if the tile should open details instead. */
export function primaryAction(e: Entity): Action | null {
  if (!e.control || isUnavailable(e)) return null;
  if (TOGGLE_DOMAINS.has(e.domain)) return { service: e.state === 'on' ? 'turn_off' : 'turn_on' };
  switch (e.domain) {
    case 'lock':
      return e.state === 'locked' ? { service: 'unlock', confirm: `Unlock ${e.name}?` } : { service: 'lock' };
    case 'cover': {
      const closed = e.state === 'closed' || e.state === 'closing';
      if (e.category === 'security' && closed) return { service: 'open_cover', confirm: `Open ${e.name}?` };
      return { service: closed ? 'open_cover' : 'close_cover' };
    }
    case 'scene': case 'script': return { service: 'turn_on' };
    case 'media_player':
      return e.state === 'playing' ? { service: 'media_pause' } : e.state === 'paused' ? { service: 'media_play' } : null;
    default: return null;
  }
}

/** Best guess at the device's state right after a command, so the UI responds instantly. */
export function predict(e: Entity, service: string, data: Record<string, any>): { state?: string; attrs?: Record<string, unknown> } | null {
  switch (service) {
    case 'turn_on': {
      if (!TOGGLE_DOMAINS.has(e.domain)) return null;
      const attrs: Record<string, unknown> = {};
      if (data.brightness_pct != null) attrs.brightness = Math.round((data.brightness_pct / 100) * 255);
      if (data.color_temp_kelvin != null) { attrs.color_temp_kelvin = data.color_temp_kelvin; attrs.color_mode = 'color_temp'; }
      if (data.rgb_color) { attrs.rgb_color = data.rgb_color; attrs.color_mode = 'rgb'; }
      return { state: 'on', attrs };
    }
    case 'turn_off': return TOGGLE_DOMAINS.has(e.domain) || e.domain === 'media_player' || e.domain === 'climate' ? { state: 'off' } : null;
    case 'lock': return { state: 'locked' };
    case 'unlock': return { state: 'unlocked' };
    case 'open_cover': return { state: 'open', attrs: e.attrs.current_position != null ? { current_position: 100 } : {} };
    case 'close_cover': return { state: 'closed', attrs: e.attrs.current_position != null ? { current_position: 0 } : {} };
    case 'set_cover_position': return { state: data.position > 0 ? 'open' : 'closed', attrs: { current_position: data.position } };
    case 'set_temperature': return { attrs: data };
    case 'set_hvac_mode': return { state: data.hvac_mode };
    case 'set_fan_mode': case 'set_preset_mode': case 'volume_set': case 'volume_mute': return { attrs: data };
    case 'set_percentage': return { state: data.percentage > 0 ? 'on' : 'off', attrs: data };
    case 'oscillate': return { attrs: data };
    case 'set_humidity': return { attrs: data };
    case 'media_play': return { state: 'playing' };
    case 'media_pause': return { state: 'paused' };
    case 'select_source': return { attrs: data };
    default: return null;
  }
}

// Order devices appear in within a room.
export const CATEGORY_ORDER = ['lights', 'plugs', 'climate', 'covers', 'security', 'media', 'cameras', 'other', 'scenes', 'sensors'];

export function sortEntities(list: Entity[]): Entity[] {
  return [...list].sort((a, b) =>
    CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || a.name.localeCompare(b.name));
}

/** A sensible starting set of favorites until the person picks their own. */
export function defaultFavorites(entities: Entity[]): string[] {
  const pick = (test: (e: Entity) => boolean, max: number) => entities.filter(test).slice(0, max).map((e) => e.id);
  return [
    ...pick((e) => e.domain === 'climate', 1),
    ...pick((e) => e.domain === 'lock', 2),
    ...pick((e) => e.domain === 'cover' && e.category === 'security', 1),
    ...pick((e) => e.domain === 'light', 4),
    ...pick((e) => e.domain === 'media_player', 1),
  ];
}

/** One-line summary of a room: "2 lights on · 71°". */
export function roomSummary(entities: Entity[]): string {
  const parts: string[] = [];
  const lightsOn = entities.filter((e) => e.domain === 'light' && e.state === 'on').length;
  if (lightsOn) parts.push(`${lightsOn} light${lightsOn > 1 ? 's' : ''} on`);
  const unlocked = entities.filter((e) => e.domain === 'lock' && e.state === 'unlocked').length;
  if (unlocked) parts.push('Unlocked');
  const openDoors = entities.filter((e) => e.domain === 'cover' && e.category === 'security' && e.state !== 'closed' && !isUnavailable(e)).length;
  if (openDoors) parts.push('Door open');
  const playing = entities.find((e) => e.domain === 'media_player' && e.state === 'playing');
  if (playing) parts.push('Playing');
  const climate = entities.find((e) => e.domain === 'climate' && e.attrs.current_temperature != null);
  const temp = climate?.attrs.current_temperature
    ?? entities.find((e) => e.domain === 'sensor' && e.attrs.device_class === 'temperature' && Number.isFinite(Number(e.state)))?.state;
  if (temp != null) parts.push(`${Math.round(Number(temp))}°`);
  if (!parts.length) {
    const count = entities.filter((e) => e.category !== 'sensors').length;
    return count ? `${count} device${count > 1 ? 's' : ''}` : 'No devices';
  }
  return parts.join(' · ');
}

export const roomName = (rooms: Room[], id: string | null) => rooms.find((r) => r.id === id)?.name ?? 'Other';

export function timeAgo(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 45) return 'Just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
