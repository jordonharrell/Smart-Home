// Icon registry. Names are stored in the database, so keep existing keys stable.
import {
  Activity, AirVent, Baby, Bath, BedDouble, BellRing, Blinds, Bot, Briefcase, Camera, Car, Cctv, Clapperboard, Coffee,
  CookingPot, DoorClosed, DoorOpen, Droplets, Fan, Flame, Flower2, Gamepad2, Gauge, Heater, Home, Lamp, LampCeiling,
  LampDesk, Lightbulb, Lock, LockOpen, Monitor, Moon, Music, PartyPopper, PawPrint, Plug, Popcorn, Power, Refrigerator,
  Shield, ShieldCheck, Siren, Snowflake, Sofa, Sparkles, Speaker, Sun, Sunrise, Thermometer, ToggleRight, Trees, Tv,
  Utensils, Warehouse, WashingMachine, Waves, Wind, Zap, Footprints, Battery, Eye, Shirt, Plane, Dumbbell, BookOpen,
  type LucideIcon,
} from 'lucide-react';
import type { Entity } from './types';

export const ICONS: Record<string, LucideIcon> = {
  lightbulb: Lightbulb, lamp: Lamp, 'lamp-ceiling': LampCeiling, 'lamp-desk': LampDesk, sun: Sun, moon: Moon,
  sunrise: Sunrise, sparkles: Sparkles, plug: Plug, power: Power, toggle: ToggleRight, zap: Zap, coffee: Coffee,
  thermometer: Thermometer, fan: Fan, flame: Flame, snowflake: Snowflake, wind: Wind, 'air-vent': AirVent,
  heater: Heater, droplets: Droplets, lock: Lock, 'lock-open': LockOpen, shield: Shield, 'shield-check': ShieldCheck,
  siren: Siren, 'door-open': DoorOpen, 'door-closed': DoorClosed, garage: Warehouse, blinds: Blinds, camera: Camera,
  cctv: Cctv, bell: BellRing, tv: Tv, speaker: Speaker, music: Music, monitor: Monitor, popcorn: Popcorn,
  clapperboard: Clapperboard, 'gamepad-2': Gamepad2, party: PartyPopper, activity: Activity, gauge: Gauge,
  footprints: Footprints, battery: Battery, eye: Eye, waves: Waves, robot: Bot, home: Home, sofa: Sofa,
  kitchen: CookingPot, utensils: Utensils, fridge: Refrigerator, bed: BedDouble, bath: Bath, baby: Baby,
  briefcase: Briefcase, laundry: WashingMachine, shirt: Shirt, car: Car, trees: Trees, flower: Flower2, paw: PawPrint,
  plane: Plane, dumbbell: Dumbbell, book: BookOpen,
};

export const DEVICE_ICON_CHOICES = [
  'lightbulb', 'lamp', 'lamp-ceiling', 'lamp-desk', 'sparkles', 'plug', 'power', 'zap', 'coffee', 'thermometer', 'fan',
  'flame', 'snowflake', 'air-vent', 'heater', 'droplets', 'lock', 'shield', 'door-closed', 'garage', 'blinds', 'camera',
  'cctv', 'bell', 'tv', 'speaker', 'music', 'monitor', 'gamepad-2', 'robot', 'laundry', 'fridge', 'car', 'trees', 'paw',
];
export const ROOM_ICON_CHOICES = [
  'sofa', 'kitchen', 'utensils', 'bed', 'bath', 'baby', 'gamepad-2', 'briefcase', 'monitor', 'laundry', 'shirt',
  'door-closed', 'garage', 'car', 'trees', 'flower', 'dumbbell', 'book', 'tv', 'home',
];
export const ROUTINE_ICON_CHOICES = [
  'sparkles', 'sun', 'sunrise', 'moon', 'bed', 'popcorn', 'clapperboard', 'party', 'music', 'coffee', 'utensils',
  'door-open', 'lock', 'shield-check', 'car', 'plane', 'home', 'flame', 'snowflake', 'paw', 'book', 'power',
];

const BINARY_ICONS: Record<string, string> = {
  motion: 'footprints', occupancy: 'footprints', presence: 'home', door: 'door-closed', window: 'blinds',
  opening: 'door-closed', garage_door: 'garage', smoke: 'siren', gas: 'siren', carbon_monoxide: 'siren',
  moisture: 'droplets', lock: 'lock', sound: 'activity', vibration: 'activity',
};
const SENSOR_ICONS: Record<string, string> = {
  temperature: 'thermometer', humidity: 'droplets', battery: 'battery', illuminance: 'sun', power: 'zap', energy: 'zap',
  moisture: 'droplets',
};

function defaultIconName(e: Entity): string {
  const dc = e.attrs.device_class as string | undefined;
  switch (e.domain) {
    case 'light': return 'lightbulb';
    case 'switch': case 'input_boolean': return dc === 'outlet' ? 'plug' : 'power';
    case 'fan': return 'fan';
    case 'humidifier': return 'droplets';
    case 'climate': return 'thermometer';
    case 'lock': return e.state === 'locked' ? 'lock' : 'lock-open';
    case 'alarm_control_panel': return e.state === 'disarmed' ? 'shield' : 'shield-check';
    case 'cover':
      if (dc === 'garage') return 'garage';
      if (dc === 'door' || dc === 'gate') return e.state === 'closed' ? 'door-closed' : 'door-open';
      return 'blinds';
    case 'camera': return /door ?bell/i.test(e.name) ? 'bell' : 'cctv';
    case 'media_player': return dc === 'tv' ? 'tv' : 'speaker';
    case 'binary_sensor': return BINARY_ICONS[dc ?? ''] ?? 'eye';
    case 'sensor': return SENSOR_ICONS[dc ?? ''] ?? 'gauge';
    case 'scene': case 'script': return 'sparkles';
    case 'vacuum': return 'robot';
    default: return 'power';
  }
}

export function Icon({ name, size = 20, className }: { name: string | null | undefined; size?: number; className?: string }) {
  const Cmp = ICONS[name ?? ''] ?? Sparkles;
  return <Cmp size={size} className={className} aria-hidden="true" />;
}

export function EntityIcon({ entity, size = 22 }: { entity: Entity; size?: number }) {
  return <Icon name={entity.icon && ICONS[entity.icon] ? entity.icon : defaultIconName(entity)} size={size} />;
}

const ROOM_GUESS: [RegExp, string][] = [
  [/living|family|lounge|den/i, 'sofa'], [/kitchen/i, 'kitchen'], [/dining/i, 'utensils'],
  [/kid|nursery|child|play/i, 'gamepad-2'], [/bed|master|primary|guest/i, 'bed'], [/bath|powder|restroom/i, 'bath'],
  [/office|study/i, 'briefcase'], [/garage/i, 'garage'], [/laundry|utility/i, 'laundry'], [/closet/i, 'shirt'],
  [/entry|hall|foyer|front|porch/i, 'door-closed'], [/yard|garden|patio|deck|outside|outdoor/i, 'trees'],
  [/gym/i, 'dumbbell'], [/media|theat/i, 'tv'], [/basement|attic/i, 'home'],
];

export function roomIconName(room: { name: string; icon: string | null }): string {
  if (room.icon && ICONS[room.icon]) return room.icon;
  return ROOM_GUESS.find(([re]) => re.test(room.name))?.[1] ?? 'home';
}
