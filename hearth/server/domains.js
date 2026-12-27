// Shared knowledge about device types: which Home Assistant domains the app
// shows, how they group into permission categories, and exactly which
// services and service fields the app is willing to send.

export const CATEGORIES = [
  { id: 'lights', label: 'Lights' },
  { id: 'plugs', label: 'Plugs & switches' },
  { id: 'climate', label: 'Climate' },
  { id: 'security', label: 'Locks, garage & alarm' },
  { id: 'covers', label: 'Blinds & shades' },
  { id: 'cameras', label: 'Cameras & doorbells' },
  { id: 'media', label: 'TVs & speakers' },
  { id: 'sensors', label: 'Sensors' },
  { id: 'scenes', label: 'Home Assistant scenes' },
  { id: 'other', label: 'Other devices' },
];

export const CATEGORY_IDS = CATEGORIES.map((c) => c.id);

const DOMAIN_CATEGORY = {
  light: 'lights',
  switch: 'plugs',
  input_boolean: 'plugs',
  climate: 'climate',
  fan: 'climate',
  humidifier: 'climate',
  lock: 'security',
  alarm_control_panel: 'security',
  cover: 'covers',
  camera: 'cameras',
  media_player: 'media',
  sensor: 'sensors',
  binary_sensor: 'sensors',
  scene: 'scenes',
  script: 'scenes',
  vacuum: 'other',
};

// Covers that are really doors belong with locks, not with blinds.
const SECURITY_COVER_CLASSES = new Set(['garage', 'door', 'gate']);

// Sensors are noisy; only show the kinds a family actually looks at.
const SENSOR_CLASSES = new Set([
  'temperature', 'humidity', 'battery', 'illuminance', 'power', 'energy',
  'carbon_dioxide', 'carbon_monoxide', 'pm25', 'aqi', 'moisture',
]);
const BINARY_SENSOR_CLASSES = new Set([
  'motion', 'occupancy', 'door', 'window', 'opening', 'garage_door', 'smoke',
  'gas', 'carbon_monoxide', 'moisture', 'lock', 'presence', 'sound', 'vibration',
]);

export function domainOf(entityId) {
  return String(entityId).split('.', 1)[0];
}

export function isSupported(entityId, attributes = {}) {
  const domain = domainOf(entityId);
  if (!(domain in DOMAIN_CATEGORY)) return false;
  if (domain === 'sensor') return SENSOR_CLASSES.has(attributes.device_class);
  if (domain === 'binary_sensor') return BINARY_SENSOR_CLASSES.has(attributes.device_class);
  return true;
}

export function categoryOf(entityId, attributes = {}) {
  const domain = domainOf(entityId);
  if (domain === 'cover' && SECURITY_COVER_CLASSES.has(attributes.device_class)) return 'security';
  return DOMAIN_CATEGORY[domain] ?? 'other';
}

// Services the app may call, per domain. Anything else is refused.
export const SERVICES = {
  light: ['turn_on', 'turn_off', 'toggle'],
  switch: ['turn_on', 'turn_off', 'toggle'],
  input_boolean: ['turn_on', 'turn_off', 'toggle'],
  fan: ['turn_on', 'turn_off', 'toggle', 'set_percentage', 'oscillate'],
  humidifier: ['turn_on', 'turn_off', 'set_humidity'],
  climate: ['set_temperature', 'set_hvac_mode', 'set_fan_mode', 'set_preset_mode', 'turn_on', 'turn_off'],
  lock: ['lock', 'unlock'],
  alarm_control_panel: ['alarm_arm_home', 'alarm_arm_away', 'alarm_arm_night', 'alarm_disarm'],
  cover: ['open_cover', 'close_cover', 'stop_cover', 'set_cover_position', 'toggle'],
  media_player: [
    'turn_on', 'turn_off', 'media_play', 'media_pause', 'media_play_pause', 'media_stop',
    'media_next_track', 'media_previous_track', 'volume_set', 'volume_mute', 'select_source',
  ],
  scene: ['turn_on'],
  script: ['turn_on'],
  vacuum: ['start', 'pause', 'stop', 'return_to_base', 'locate'],
};

// Service fields the app may pass through, with a validator for each.
const num = (min, max) => (v) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const str = (v) => typeof v === 'string' && v.length > 0 && v.length <= 100;
const bool = (v) => typeof v === 'boolean';
const DATA_FIELDS = {
  brightness: num(0, 255),
  brightness_pct: num(0, 100),
  color_temp_kelvin: num(1000, 12000),
  rgb_color: (v) => Array.isArray(v) && v.length === 3 && v.every(num(0, 255)),
  percentage: num(0, 100),
  oscillating: bool,
  temperature: num(-50, 150),
  target_temp_high: num(-50, 150),
  target_temp_low: num(-50, 150),
  hvac_mode: str,
  fan_mode: str,
  preset_mode: str,
  humidity: num(0, 100),
  position: num(0, 100),
  volume_level: num(0, 1),
  is_volume_muted: bool,
  source: str,
  code: str,
};

export function isAllowedService(entityId, service) {
  return SERVICES[domainOf(entityId)]?.includes(service) ?? false;
}

/** Returns a cleaned copy of `data`, or throws on an unknown or invalid field. */
export function cleanServiceData(data) {
  const out = {};
  if (data == null) return out;
  if (typeof data !== 'object' || Array.isArray(data)) throw new Error('Service data must be an object');
  for (const [key, value] of Object.entries(data)) {
    const valid = DATA_FIELDS[key];
    if (!valid) throw new Error(`Unsupported field: ${key}`);
    if (!valid(value)) throw new Error(`Invalid value for ${key}`);
    out[key] = value;
  }
  return out;
}

// Attributes forwarded to the browser. Everything else stays on the server.
export const CLIENT_ATTRS = [
  'device_class', 'unit_of_measurement', 'supported_features',
  'brightness', 'color_mode', 'supported_color_modes', 'color_temp_kelvin',
  'min_color_temp_kelvin', 'max_color_temp_kelvin', 'rgb_color',
  'percentage', 'oscillating',
  'temperature', 'current_temperature', 'target_temp_high', 'target_temp_low',
  'hvac_modes', 'hvac_action', 'min_temp', 'max_temp', 'target_temp_step',
  'fan_mode', 'fan_modes', 'preset_mode', 'preset_modes', 'current_humidity', 'humidity',
  'current_position',
  'volume_level', 'is_volume_muted', 'media_title', 'media_artist', 'app_name', 'source', 'source_list',
  'battery_level', 'code_format',
];

/** A short human description of a service call, for the activity log. */
export function describeAction(service, data = {}) {
  switch (service) {
    case 'turn_on':
      if (data.brightness_pct != null) return `set to ${Math.round(data.brightness_pct)}%`;
      if (data.rgb_color || data.color_temp_kelvin) return 'changed color';
      return 'turned on';
    case 'turn_off': return 'turned off';
    case 'toggle': return 'toggled';
    case 'lock': return 'locked';
    case 'unlock': return 'unlocked';
    case 'open_cover': return 'opened';
    case 'close_cover': return 'closed';
    case 'stop_cover': return 'stopped';
    case 'set_cover_position': return `set to ${Math.round(data.position)}% open`;
    case 'set_temperature':
      return data.temperature != null ? `set to ${data.temperature}°` : 'changed target temperature';
    case 'set_hvac_mode': return `set mode to ${String(data.hvac_mode).replace('_', '/')}`;
    case 'set_fan_mode': return `set fan to ${data.fan_mode}`;
    case 'set_preset_mode': return `set preset to ${data.preset_mode}`;
    case 'set_percentage': return `set speed to ${Math.round(data.percentage)}%`;
    case 'set_humidity': return `set humidity to ${data.humidity}%`;
    case 'media_play': return 'pressed play';
    case 'media_pause': return 'paused';
    case 'media_play_pause': return 'pressed play/pause';
    case 'media_stop': return 'stopped';
    case 'media_next_track': return 'skipped forward';
    case 'media_previous_track': return 'skipped back';
    case 'volume_set': return `set volume to ${Math.round(data.volume_level * 100)}%`;
    case 'volume_mute': return data.is_volume_muted ? 'muted' : 'unmuted';
    case 'select_source': return `switched to ${data.source}`;
    case 'alarm_disarm': return 'disarmed';
    case 'alarm_arm_home': return 'armed (home)';
    case 'alarm_arm_away': return 'armed (away)';
    case 'alarm_arm_night': return 'armed (night)';
    case 'start': return 'started';
    case 'pause': return 'paused';
    case 'stop': return 'stopped';
    case 'return_to_base': return 'sent back to dock';
    case 'locate': return 'located';
    default: return service.replaceAll('_', ' ');
  }
}
