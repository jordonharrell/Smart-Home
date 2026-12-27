// Roles and permissions.
//
// A role's `perms` looks like:
//   {
//     admin: false,             // manage family, devices, rooms, connection
//     manageRoutines: false,    // create / edit / delete routines
//     viewActivity: false,      // see the household activity log
//     rooms: 'all' | [roomId],  // which rooms the role can see at all
//     categories: { lights: 'control' | 'view' | 'none', ... }
//   }
import { CATEGORY_IDS } from './domains.js';

const all = (level) => Object.fromEntries(CATEGORY_IDS.map((id) => [id, level]));

export const DEFAULT_ROLES = [
  {
    id: 'admin', name: 'Admin',
    perms: { admin: true, manageRoutines: true, viewActivity: true, rooms: 'all', categories: all('control') },
  },
  {
    id: 'adult', name: 'Adult',
    perms: { admin: false, manageRoutines: true, viewActivity: true, rooms: 'all', categories: all('control') },
  },
  {
    id: 'kid', name: 'Kid',
    perms: {
      admin: false, manageRoutines: false, viewActivity: false, rooms: 'all',
      categories: {
        ...all('none'), lights: 'control', plugs: 'control', media: 'control', covers: 'control',
        climate: 'view', sensors: 'view',
      },
    },
  },
  {
    id: 'guest', name: 'Guest',
    perms: {
      admin: false, manageRoutines: false, viewActivity: false, rooms: 'all',
      categories: { ...all('none'), lights: 'control', plugs: 'control', media: 'control', climate: 'view' },
    },
  },
];

const LEVELS = new Set(['control', 'view', 'none']);

/** Validates and normalizes a perms object coming from the admin UI. */
export function normalizePerms(input) {
  if (!input || typeof input !== 'object') throw new Error('Invalid permissions');
  const categories = {};
  for (const id of CATEGORY_IDS) {
    const level = input.categories?.[id] ?? 'none';
    if (!LEVELS.has(level)) throw new Error(`Invalid access level for ${id}`);
    categories[id] = level;
  }
  let rooms = 'all';
  if (input.rooms !== 'all' && input.rooms != null) {
    if (!Array.isArray(input.rooms) || !input.rooms.every((r) => typeof r === 'string')) {
      throw new Error('Invalid room list');
    }
    rooms = [...new Set(input.rooms)];
  }
  return {
    admin: !!input.admin,
    manageRoutines: !!input.admin || !!input.manageRoutines,
    viewActivity: !!input.admin || !!input.viewActivity,
    rooms: input.admin ? 'all' : rooms,
    categories: input.admin ? all('control') : categories,
  };
}

export function canSeeRoom(perms, roomId) {
  if (perms.admin || perms.rooms === 'all') return true;
  return roomId != null && perms.rooms.includes(roomId);
}

/** 'control' | 'view' | 'none' for one entity ({ category, room }). */
export function accessLevel(perms, entity) {
  if (perms.admin) return 'control';
  if (!canSeeRoom(perms, entity.room)) return 'none';
  return perms.categories?.[entity.category] ?? 'none';
}
