// A simulated house, so the app is fully usable before (or without) Home
// Assistant. It speaks the same entity/service vocabulary as Home Assistant.
import { EventEmitter } from 'node:events';
import { domainOf } from '../domains.js';

const AREAS = [
  { id: 'living_room', name: 'Living Room' },
  { id: 'kitchen', name: 'Kitchen' },
  { id: 'primary_bedroom', name: 'Primary Bedroom' },
  { id: 'kids_room', name: "Kids' Room" },
  { id: 'entry', name: 'Entry' },
  { id: 'garage', name: 'Garage' },
  { id: 'backyard', name: 'Backyard' },
];

const LIGHT_DIM = { supported_color_modes: ['brightness'], color_mode: 'brightness' };
const LIGHT_TEMP = {
  supported_color_modes: ['color_temp'], color_mode: 'color_temp',
  min_color_temp_kelvin: 2200, max_color_temp_kelvin: 6500,
};
const LIGHT_COLOR = {
  supported_color_modes: ['color_temp', 'rgb'], color_mode: 'color_temp',
  min_color_temp_kelvin: 2000, max_color_temp_kelvin: 6500,
};

// [entity_id, area, friendly name, state, attributes]
const SEED = [
  ['light.living_room_ceiling', 'living_room', 'Ceiling Lights', 'on', { ...LIGHT_TEMP, brightness: 204, color_temp_kelvin: 3000 }],
  ['light.living_room_lamp', 'living_room', 'Reading Lamp', 'off', { ...LIGHT_COLOR, brightness: 128, color_temp_kelvin: 2700, rgb_color: [255, 180, 107] }],
  ['media_player.living_room_tv', 'living_room', 'Living Room TV', 'playing', {
    device_class: 'tv', volume_level: 0.35, is_volume_muted: false, media_title: 'Bluey', app_name: 'Disney+',
    source: 'Disney+', source_list: ['Disney+', 'YouTube', 'Netflix', 'HDMI 1'],
  }],
  ['switch.living_room_fireplace', 'living_room', 'Fireplace Plug', 'off', { device_class: 'outlet' }],
  ['cover.living_room_blinds', 'living_room', 'Blinds', 'open', { device_class: 'blind', current_position: 100 }],
  ['sensor.living_room_temperature', 'living_room', 'Temperature', '71.4', { device_class: 'temperature', unit_of_measurement: '°F' }],
  ['binary_sensor.living_room_motion', 'living_room', 'Motion', 'off', { device_class: 'motion' }],
  ['climate.thermostat', 'living_room', 'Thermostat', 'heat', {
    temperature: 70, current_temperature: 71, current_humidity: 41, hvac_action: 'idle',
    hvac_modes: ['off', 'heat', 'cool', 'heat_cool'], min_temp: 50, max_temp: 90, target_temp_step: 1,
    fan_mode: 'auto', fan_modes: ['auto', 'on'],
  }],

  ['light.kitchen_ceiling', 'kitchen', 'Kitchen Lights', 'on', { ...LIGHT_DIM, brightness: 255 }],
  ['light.kitchen_cabinets', 'kitchen', 'Under-Cabinet Strip', 'off', { ...LIGHT_COLOR, brightness: 153, color_temp_kelvin: 4000, rgb_color: [255, 209, 163] }],
  ['switch.coffee_maker', 'kitchen', 'Coffee Maker', 'off', { device_class: 'outlet' }],
  ['media_player.kitchen_speaker', 'kitchen', 'Kitchen Speaker', 'paused', {
    device_class: 'speaker', volume_level: 0.4, is_volume_muted: false, media_title: 'Morning Mix', media_artist: 'Spotify',
  }],
  ['binary_sensor.kitchen_leak', 'kitchen', 'Sink Leak Sensor', 'off', { device_class: 'moisture' }],

  ['light.bedroom_lamps', 'primary_bedroom', 'Bedside Lamps', 'off', { ...LIGHT_TEMP, brightness: 102, color_temp_kelvin: 2400 }],
  ['fan.bedroom_fan', 'primary_bedroom', 'Ceiling Fan', 'off', { percentage: 33, oscillating: false }],
  ['cover.bedroom_shades', 'primary_bedroom', 'Shades', 'closed', { device_class: 'shade', current_position: 0 }],
  ['sensor.bedroom_temperature', 'primary_bedroom', 'Temperature', '69.8', { device_class: 'temperature', unit_of_measurement: '°F' }],

  ['light.kids_room_ceiling', 'kids_room', 'Ceiling Light', 'on', { ...LIGHT_DIM, brightness: 178 }],
  ['light.kids_night_light', 'kids_room', 'Night Light', 'off', { ...LIGHT_COLOR, brightness: 51, color_mode: 'rgb', rgb_color: [120, 140, 255], color_temp_kelvin: 2700 }],
  ['media_player.kids_speaker', 'kids_room', 'Kids Speaker', 'off', { device_class: 'speaker', volume_level: 0.25, is_volume_muted: false }],

  ['lock.front_door', 'entry', 'Front Door', 'locked', {}],
  ['camera.doorbell', 'entry', 'Doorbell', 'idle', {}],
  ['binary_sensor.front_door_contact', 'entry', 'Front Door Sensor', 'off', { device_class: 'door' }],
  ['light.porch', 'entry', 'Porch Light', 'off', { ...LIGHT_DIM, brightness: 255 }],
  ['alarm_control_panel.home', 'entry', 'Alarm', 'disarmed', { code_format: null }],

  ['cover.garage_door', 'garage', 'Garage Door', 'closed', { device_class: 'garage', current_position: 0 }],
  ['light.garage', 'garage', 'Garage Light', 'off', {}],
  ['camera.garage', 'garage', 'Garage Camera', 'idle', {}],
  ['vacuum.rosie', 'garage', 'Rosie the Vacuum', 'docked', { battery_level: 100 }],

  ['camera.backyard', 'backyard', 'Backyard Camera', 'idle', {}],
  ['light.patio_string', 'backyard', 'Patio String Lights', 'off', { ...LIGHT_DIM, brightness: 204 }],
  ['switch.sprinklers', 'backyard', 'Sprinklers', 'off', {}],
  ['sensor.backyard_temperature', 'backyard', 'Outdoor Temperature', '58.2', { device_class: 'temperature', unit_of_measurement: '°F' }],

  ['scene.movie_night', null, 'Movie Night', '2024-01-01T00:00:00+00:00', {}],
];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class DemoProvider extends EventEmitter {
  mode = 'demo';
  status = { connected: false, error: null };
  states = new Map();
  areas = AREAS;
  entityAreas = new Map();
  entityInfo = new Map();
  config = { temperatureUnit: '°F', locationName: 'Demo Home' };
  #timer = null;

  async start() {
    for (const [id, area, name, state, attributes] of SEED) {
      this.states.set(id, {
        state, attributes: { friendly_name: name, ...structuredClone(attributes) },
        last_changed: new Date().toISOString(),
      });
      if (area) this.entityAreas.set(id, area);
    }
    this.status = { connected: true, error: null };
    this.emit('status', this.status);
    this.#timer = setInterval(() => this.#drift(), 30_000);
    this.#timer.unref();
  }

  stop() {
    clearInterval(this.#timer);
    this.removeAllListeners();
  }

  #set(id, state, attrs = {}) {
    const cur = this.states.get(id);
    if (!cur) return;
    const next = {
      state: state ?? cur.state,
      attributes: { ...cur.attributes, ...attrs },
      last_changed: state != null && state !== cur.state ? new Date().toISOString() : cur.last_changed,
    };
    this.states.set(id, next);
    this.emit('state', id, next);
  }

  // Sensors wander a little so the dashboard feels alive.
  #drift() {
    for (const [id, s] of this.states) {
      if (s.attributes.device_class !== 'temperature' || domainOf(id) !== 'sensor') continue;
      const next = Number(s.state) + (Math.random() - 0.5) * 0.4;
      this.#set(id, next.toFixed(1));
    }
  }

  async callService(domain, service, data, entityId) {
    const cur = this.states.get(entityId);
    if (!cur) throw new Error(`Unknown device: ${entityId}`);
    const a = cur.attributes;
    const isOn = !['off', 'unavailable', 'closed', 'docked', 'idle'].includes(cur.state);

    switch (`${domain}.${service}`) {
      case 'light.turn_on': {
        const attrs = {};
        if (data.brightness != null) attrs.brightness = clamp(Math.round(data.brightness), 1, 255);
        if (data.brightness_pct != null) attrs.brightness = clamp(Math.round((data.brightness_pct / 100) * 255), 1, 255);
        if (data.color_temp_kelvin != null) { attrs.color_temp_kelvin = data.color_temp_kelvin; attrs.color_mode = 'color_temp'; }
        if (data.rgb_color) { attrs.rgb_color = data.rgb_color; attrs.color_mode = 'rgb'; }
        return this.#set(entityId, 'on', attrs);
      }
      case 'light.turn_off': case 'switch.turn_off': case 'input_boolean.turn_off':
      case 'fan.turn_off': case 'humidifier.turn_off': case 'media_player.turn_off':
        return this.#set(entityId, 'off');
      case 'switch.turn_on': case 'input_boolean.turn_on': case 'humidifier.turn_on':
        return this.#set(entityId, 'on');
      case 'light.toggle': case 'switch.toggle': case 'input_boolean.toggle': case 'fan.toggle':
        return this.#set(entityId, cur.state === 'on' ? 'off' : 'on');
      case 'fan.turn_on':
        return this.#set(entityId, 'on', data.percentage != null ? { percentage: data.percentage } : {});
      case 'fan.set_percentage':
        return this.#set(entityId, data.percentage > 0 ? 'on' : 'off', { percentage: data.percentage });
      case 'fan.oscillate':
        return this.#set(entityId, null, { oscillating: !!data.oscillating });

      case 'climate.set_temperature': {
        const attrs = {};
        for (const key of ['temperature', 'target_temp_high', 'target_temp_low']) {
          if (data[key] != null) attrs[key] = clamp(data[key], a.min_temp, a.max_temp);
        }
        return this.#set(entityId, data.hvac_mode ?? null, { ...attrs, ...this.#hvacAction(cur.state, { ...a, ...attrs }) });
      }
      case 'climate.set_hvac_mode':
        if (!a.hvac_modes.includes(data.hvac_mode)) throw new Error('Unsupported mode');
        return this.#set(entityId, data.hvac_mode, this.#hvacAction(data.hvac_mode, a));
      case 'climate.turn_off': return this.#set(entityId, 'off', { hvac_action: 'off' });
      case 'climate.turn_on': return this.#set(entityId, 'heat', this.#hvacAction('heat', a));
      case 'climate.set_fan_mode': return this.#set(entityId, null, { fan_mode: data.fan_mode });
      case 'climate.set_preset_mode': return this.#set(entityId, null, { preset_mode: data.preset_mode });

      case 'lock.lock': return this.#set(entityId, 'locked');
      case 'lock.unlock': return this.#set(entityId, 'unlocked');

      case 'cover.open_cover': return this.#set(entityId, 'open', { current_position: 100 });
      case 'cover.close_cover': return this.#set(entityId, 'closed', { current_position: 0 });
      case 'cover.stop_cover': return this.#set(entityId, null);
      case 'cover.toggle':
        return cur.state === 'closed'
          ? this.#set(entityId, 'open', { current_position: 100 })
          : this.#set(entityId, 'closed', { current_position: 0 });
      case 'cover.set_cover_position':
        return this.#set(entityId, data.position > 0 ? 'open' : 'closed', { current_position: data.position });

      case 'media_player.turn_on': return this.#set(entityId, 'idle');
      case 'media_player.media_play': return this.#set(entityId, 'playing');
      case 'media_player.media_pause': return this.#set(entityId, 'paused');
      case 'media_player.media_stop': return this.#set(entityId, 'idle');
      case 'media_player.media_play_pause': return this.#set(entityId, cur.state === 'playing' ? 'paused' : 'playing');
      case 'media_player.media_next_track': case 'media_player.media_previous_track':
        return this.#set(entityId, isOn ? 'playing' : null);
      case 'media_player.volume_set': return this.#set(entityId, null, { volume_level: data.volume_level });
      case 'media_player.volume_mute': return this.#set(entityId, null, { is_volume_muted: !!data.is_volume_muted });
      case 'media_player.select_source':
        return this.#set(entityId, 'playing', { source: data.source, app_name: data.source });

      case 'alarm_control_panel.alarm_disarm': return this.#set(entityId, 'disarmed');
      case 'alarm_control_panel.alarm_arm_home': return this.#set(entityId, 'armed_home');
      case 'alarm_control_panel.alarm_arm_away': return this.#set(entityId, 'armed_away');
      case 'alarm_control_panel.alarm_arm_night': return this.#set(entityId, 'armed_night');

      case 'vacuum.start': return this.#set(entityId, 'cleaning');
      case 'vacuum.pause': return this.#set(entityId, 'paused');
      case 'vacuum.stop': return this.#set(entityId, 'idle');
      case 'vacuum.return_to_base': return this.#set(entityId, 'docked');
      case 'vacuum.locate': return undefined;

      case 'scene.turn_on': case 'script.turn_on':
        if (entityId === 'scene.movie_night') {
          await this.callService('light', 'turn_on', { brightness_pct: 20 }, 'light.living_room_ceiling');
          await this.callService('light', 'turn_off', {}, 'light.living_room_lamp');
          await this.callService('cover', 'close_cover', {}, 'cover.living_room_blinds');
        }
        return this.#set(entityId, new Date().toISOString());

      default:
        throw new Error(`The demo home can't do ${domain}.${service}`);
    }
  }

  #hvacAction(mode, a) {
    const cur = a.current_temperature;
    if (mode === 'off') return { hvac_action: 'off' };
    if (mode === 'heat') return { hvac_action: cur < a.temperature ? 'heating' : 'idle' };
    if (mode === 'cool') return { hvac_action: cur > a.temperature ? 'cooling' : 'idle' };
    return { hvac_action: 'idle' };
  }

  async cameraSnapshot(entityId) {
    const cur = this.states.get(entityId);
    if (!cur) throw new Error('Unknown camera');
    const name = cur.attributes.friendly_name;
    const now = new Date();
    const t = now.getSeconds();
    const stamp = now.toLocaleString('en-US', { hour12: false });
    const hue = [...entityId].reduce((n, ch) => n + ch.charCodeAt(0), 0) % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="hsl(${hue} 30% 22%)"/><stop offset="1" stop-color="hsl(${hue} 25% 9%)"/></linearGradient></defs>
<rect width="640" height="360" fill="url(#g)"/>
<path d="M0 280 L160 215 L330 250 L480 200 L640 240 L640 360 L0 360Z" fill="hsl(${hue} 22% 15%)"/>
<rect x="90" y="150" width="130" height="110" fill="hsl(${hue} 18% 26%)"/><path d="M75 150 L155 95 L235 150Z" fill="hsl(${hue} 18% 32%)"/>
<rect x="140" y="200" width="30" height="60" fill="hsl(${hue} 30% 12%)"/>
<circle cx="${420 + Math.sin(t / 9.5) * 60}" cy="${255 + Math.cos(t / 9.5) * 6}" r="7" fill="hsl(${hue} 60% 75%)" opacity=".8"/>
<rect width="640" height="34" fill="#000" opacity=".45"/>
<circle cx="20" cy="17" r="5" fill="#e5484d"/>
<text x="34" y="22" font-family="monospace" font-size="14" fill="#fff">DEMO · ${name.replace(/[<&>]/g, '')}</text>
<text x="626" y="22" text-anchor="end" font-family="monospace" font-size="14" fill="#fff">${stamp}</text>
</svg>`;
    return { contentType: 'image/svg+xml', body: Buffer.from(svg) };
  }
}
