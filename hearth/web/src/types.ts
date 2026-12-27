export type Attrs = Record<string, any>;

export interface Entity {
  id: string;
  domain: string;
  category: string;
  name: string;
  icon: string | null;
  room: string | null;
  state: string;
  attrs: Attrs;
  lastChanged: string | null;
  control: boolean;
  hidden?: boolean;
}

export interface Room {
  id: string;
  name: string;
  icon: string | null;
  sort: number | null;
  hidden: boolean;
  custom: boolean;
}

export interface RoutineAction {
  entityId: string | null;
  service: string | null;
  data: Record<string, any>;
  name?: string;
  summary?: string;
  allowed?: boolean;
}

export interface Schedule { time: string; days: number[]; enabled: boolean }

export interface Routine {
  id: string;
  name: string;
  icon: string;
  color: string;
  actions: RoutineAction[];
  schedule: Schedule | null;
}

export type Level = 'control' | 'view' | 'none';

export interface Perms {
  admin: boolean;
  manageRoutines: boolean;
  viewActivity: boolean;
  rooms: 'all' | string[];
  categories: Record<string, Level>;
}

export interface Role { id: string; name: string; builtin: boolean; perms: Perms }

export type SectionId = 'routines' | 'favorites' | 'cameras' | 'rooms';

export interface Prefs {
  theme?: 'system' | 'light' | 'dark';
  accent?: string;
  favorites?: string[];
  sections?: { id: SectionId; on: boolean }[];
  compact?: boolean;
}

export interface Me {
  id: string;
  username: string;
  name: string;
  color: string;
  prefs: Prefs;
  role: { id: string; name: string };
  perms: Perms;
}

export interface Connection { mode: 'demo' | 'homeassistant' | 'none'; connected: boolean; error: string | null }

export interface Category { id: string; label: string }

export interface HomeData {
  household: string;
  connection: Connection;
  temperatureUnit: string;
  timeZone: string;
  categories: Category[];
  rooms: Room[];
  entities: Entity[];
  routines: Routine[];
  me: Me;
}

export interface FamilyUser {
  id: string; username: string; name: string; color: string; roleId: string; disabled: boolean; createdAt: number;
}

export interface Invite { token: string; roleId: string; label: string; createdAt: number; expiresAt: number }

export interface ActivityItem {
  id: number; ts: number; userId: string | null; userName: string; kind: string; entityId: string | null; summary: string;
}
