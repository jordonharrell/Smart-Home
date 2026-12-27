// Every room with its devices, and the single-room view.
import { useMemo } from 'react';
import { CameraCard, SensorRow, TileGrid } from '../components/devices';
import { Empty, PageHeader } from '../components/ui';
import { roomSummary, sortEntities } from '../entity';
import { Icon, roomIconName } from '../icons';
import { linkProps } from '../router';
import { callService, useStore } from '../store';
import type { Entity } from '../types';
import { OfflineBanner } from './Home';

const isSensor = (e: Entity) => e.category === 'sensors';
const isCamera = (e: Entity) => e.domain === 'camera';

function useEntities() {
  const map = useStore((s) => s.entities);
  return useMemo(() => sortEntities(Object.values(map)), [map]);
}

export function Rooms() {
  const rooms = useStore((s) => s.home!.rooms);
  const entities = useEntities();
  const groups = [
    ...rooms.map((room) => ({ room, list: entities.filter((e) => e.room === room.id) })),
    { room: null, list: entities.filter((e) => !e.room || !rooms.some((r) => r.id === e.room)) },
  ].filter((g) => g.list.length > 0);

  return (
    <div className="page">
      <PageHeader title="Rooms" />
      <OfflineBanner />
      {groups.length === 0 && <Empty icon="home" title="No devices yet">Devices you have access to will show up here.</Empty>}
      {groups.map(({ room, list }) => {
        const main = list.filter((e) => !isSensor(e) && !isCamera(e));
        const extras = list.length - main.length;
        const head = (
          <>
            <span className="tile-icon small"><Icon name={room ? roomIconName(room) : 'home'} size={16} /></span>
            <h2>{room?.name ?? 'Other devices'}</h2>
            <span className="muted">{roomSummary(list)}</span>
          </>
        );
        return (
          <section key={room?.id ?? 'other'}>
            {room
              ? <a className="section-head room-head" {...linkProps(`/rooms/${encodeURIComponent(room.id)}`)}>{head}</a>
              : <div className="section-head room-head">{head}</div>}
            {main.length > 0 && <TileGrid entities={main} />}
            {extras > 0 && room && (
              <a className="more-link" {...linkProps(`/rooms/${encodeURIComponent(room.id)}`)}>
                {main.length ? `+ ${extras} more (cameras and sensors)` : `${extras} camera${extras > 1 ? 's' : ''} and sensors`}
              </a>
            )}
            {!room && list.filter(isCamera).length > 0 && <div className="camera-strip">{list.filter(isCamera).map((e) => <CameraCard key={e.id} entity={e} />)}</div>}
            {!room && list.filter(isSensor).length > 0 && <div className="sensor-list">{list.filter(isSensor).map((e) => <SensorRow key={e.id} entity={e} />)}</div>}
          </section>
        );
      })}
    </div>
  );
}

export function RoomPage({ id }: { id: string }) {
  const room = useStore((s) => s.home!.rooms.find((r) => r.id === id));
  const categories = useStore((s) => s.home!.categories);
  const all = useEntities();
  const entities = all.filter((e) => e.room === id);

  if (!room) {
    return (
      <div className="page">
        <PageHeader title="Room not found" back="/rooms" />
        <Empty icon="home" title="This room isn't available">It may have been removed, or you may not have access to it.</Empty>
      </div>
    );
  }

  const lightsOn = entities.filter((e) => e.domain === 'light' && e.state === 'on' && e.control);
  const cameras = entities.filter(isCamera);
  const sensors = entities.filter(isSensor);
  const main = entities.filter((e) => !isSensor(e) && !isCamera(e));
  const groups = categories
    .map((c) => ({ ...c, list: main.filter((e) => e.category === c.id) }))
    .filter((g) => g.list.length > 0);
  // Follow the app's display order rather than the permission list's order.
  const order = ['lights', 'plugs', 'climate', 'covers', 'security', 'media', 'other', 'scenes'];
  groups.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));

  return (
    <div className="page">
      <PageHeader
        title={room.name} subtitle={roomSummary(entities)} back="/rooms"
        actions={lightsOn.length > 0 && (
          <button className="btn" onClick={() => lightsOn.forEach((e) => callService(e, 'turn_off'))}>Lights off</button>
        )}
      />
      <OfflineBanner />
      {entities.length === 0 && <Empty icon={roomIconName(room)} title="Nothing here yet">No devices in this room are shared with you.</Empty>}
      {groups.map((g) => (
        <section key={g.id}>
          <div className="section-head"><h2>{g.label}</h2></div>
          <TileGrid entities={g.list} />
        </section>
      ))}
      {cameras.length > 0 && (
        <section>
          <div className="section-head"><h2>Cameras</h2></div>
          <div className="camera-strip">{cameras.map((e) => <CameraCard key={e.id} entity={e} />)}</div>
        </section>
      )}
      {sensors.length > 0 && (
        <section>
          <div className="section-head"><h2>Sensors</h2></div>
          <div className="sensor-list">{sensors.map((e) => <SensorRow key={e.id} entity={e} />)}</div>
        </section>
      )}
    </div>
  );
}
