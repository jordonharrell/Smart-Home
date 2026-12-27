// Admin: organize devices and rooms.
import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import { DeviceEditor } from '../components/devices';
import { Empty, Field, IconPicker, PageHeader, Sheet, confirm, useAction } from '../components/ui';
import { stateLabel } from '../entity';
import { EntityIcon, Icon, ROOM_ICON_CHOICES, roomIconName } from '../icons';
import { loadHome, toastError, useStore } from '../store';
import type { Entity, Room } from '../types';

interface DevicesData { entities: Entity[]; rooms: Room[] }

function useDevices() {
  const [data, setData] = useState<DevicesData | null>(null);
  // Reload whenever the home's shape changes (the store refreshes on server "refresh" events).
  const home = useStore((s) => s.home);
  const load = () => api.get<DevicesData>('/api/admin/devices').then(setData).catch(toastError);
  useEffect(() => { load(); }, [home]);
  return { data, load };
}

export function DeviceSettings() {
  const { data, load } = useDevices();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Entity | null>(null);

  const groups = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const list = data.entities.filter((e) => !q || e.name.toLowerCase().includes(q) || e.id.includes(q));
    return [
      ...data.rooms.map((room) => ({ key: room.id, title: room.name + (room.hidden ? ' (hidden room)' : ''), list: list.filter((e) => e.room === room.id) })),
      { key: 'none', title: 'No room', list: list.filter((e) => !e.room) },
    ].filter((g) => g.list.length > 0);
  }, [data, query]);

  const setHidden = async (e: Entity, hidden: boolean) => {
    try { await api.patch(`/api/admin/devices/${encodeURIComponent(e.id)}`, { hidden }); await load(); } catch (err) { toastError(err); }
  };

  return (
    <div className="page narrow">
      <PageHeader title="Devices" subtitle="Changes here apply to everyone in the home." back="/settings" />
      <input type="search" className="search" placeholder="Search devices" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search devices" />
      {data && groups.length === 0 && <Empty icon="lightbulb" title="No devices found">{query ? 'Try a different search.' : 'Devices from Home Assistant will appear here.'}</Empty>}
      {groups.map((g) => (
        <section key={g.key}>
          <h2 className="menu-title">{g.title}</h2>
          <ul className="menu">
            {g.list.map((e) => {
              // Hidden because its whole room is hidden, rather than by its own switch.
              const viaRoom = e.hidden && data!.rooms.find((r) => r.id === e.room)?.hidden;
              return (
                <li key={e.id} className={`menu-row${e.hidden ? ' dim' : ''}`}>
                  <span className="tile-icon small"><EntityIcon entity={e} size={16} /></span>
                  <span className="grow">
                    <strong>{e.name}</strong>
                    <span className="muted">{stateLabel(e)}{e.hidden && ' · hidden'}</span>
                  </span>
                  <button className="icon-btn" aria-label={`Edit ${e.name}`} onClick={() => setEditing(e)}><Pencil size={18} /></button>
                  <button className="icon-btn" disabled={!!viaRoom} aria-label={e.hidden ? `Show ${e.name}` : `Hide ${e.name}`}
                    title={viaRoom ? 'Its room is hidden' : undefined} onClick={() => setHidden(e, !e.hidden)}>
                    {e.hidden ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {editing && (
        <Sheet title={`Edit ${editing.name}`} onClose={() => setEditing(null)}>
          <DeviceEditor entity={editing} onDone={() => { setEditing(null); load(); }} />
        </Sheet>
      )}
    </div>
  );
}

function RoomSheet({ room, onClose, onChanged }: { room: Room | null; onClose: () => void; onChanged: () => void }) {
  const [name, setName] = useState(room?.name ?? '');
  const [icon, setIcon] = useState<string | null>(room?.icon ?? null);
  const { busy, error, run } = useAction();
  const save = () => run(async () => {
    if (room) await api.patch(`/api/admin/rooms/${encodeURIComponent(room.id)}`, { name, icon });
    else await api.post('/api/admin/rooms', { name, icon });
    await loadHome();
    onChanged();
    onClose();
  });
  return (
    <Sheet title={room ? `Edit ${room.name}` : 'New room'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Room name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required autoFocus={!room} /></Field>
        <div className="field">
          <span className="field-label">Icon</span>
          <IconPicker value={icon ?? (name ? roomIconName({ name, icon: null }) : null)} choices={ROOM_ICON_CHOICES} onChange={setIcon} />
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row end">
          {room?.custom && (
            <button type="button" className="btn danger-text" disabled={busy} onClick={async () => {
              if (!await confirm(`Delete ${room.name}? Its devices go back to where Home Assistant has them.`, { confirmLabel: 'Delete', danger: true })) return;
              run(async () => { await api.del(`/api/admin/rooms/${encodeURIComponent(room.id)}`); await loadHome(); onChanged(); onClose(); });
            }}><Trash2 size={16} /> Delete</button>
          )}
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>Save</button>
        </div>
      </form>
    </Sheet>
  );
}

export function RoomSettings() {
  const { data, load } = useDevices();
  const [editing, setEditing] = useState<Room | 'new' | null>(null);
  const rooms = data?.rooms ?? [];

  const move = async (i: number, dir: -1 | 1) => {
    const ids = rooms.map((r) => r.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    try { await api.put('/api/admin/rooms/order', { ids }); await load(); } catch (err) { toastError(err); }
  };
  const setHidden = async (room: Room, hidden: boolean) => {
    try { await api.patch(`/api/admin/rooms/${encodeURIComponent(room.id)}`, { hidden }); await load(); } catch (err) { toastError(err); }
  };

  return (
    <div className="page narrow">
      <PageHeader title="Rooms" subtitle="Rooms come from Home Assistant. You can also add your own." back="/settings"
        actions={<button className="btn primary" onClick={() => setEditing('new')}><Plus size={18} /> Add</button>} />
      {data && rooms.length === 0 && <Empty icon="sofa" title="No rooms yet">Add a room, then assign devices to it under Devices.</Empty>}
      <ul className="menu">
        {rooms.map((room, i) => (
          <li key={room.id} className={`menu-row${room.hidden ? ' dim' : ''}`}>
            <span className="tile-icon small"><Icon name={roomIconName(room)} size={16} /></span>
            <span className="grow">
              <strong>{room.name}</strong>
              <span className="muted">
                {data!.entities.filter((e) => e.room === room.id).length} devices{room.custom && ' · added here'}{room.hidden && ' · hidden'}
              </span>
            </span>
            <button className="icon-btn" disabled={i === 0} aria-label={`Move ${room.name} up`} onClick={() => move(i, -1)}><ArrowUp size={18} /></button>
            <button className="icon-btn" disabled={i === rooms.length - 1} aria-label={`Move ${room.name} down`} onClick={() => move(i, 1)}><ArrowDown size={18} /></button>
            <button className="icon-btn" aria-label={`Edit ${room.name}`} onClick={() => setEditing(room)}><Pencil size={18} /></button>
            <button className="icon-btn" aria-label={room.hidden ? `Show ${room.name}` : `Hide ${room.name}`} onClick={() => setHidden(room, !room.hidden)}>
              {room.hidden ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </li>
        ))}
      </ul>
      {editing && <RoomSheet room={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onChanged={load} />}
    </div>
  );
}
