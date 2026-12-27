// The home screen: status at a glance, routines, favorites, cameras and rooms.
import { useMemo, useState } from 'react';
import { ChevronRight, WifiOff } from 'lucide-react';
import { CameraCard, TileGrid, useFavorites } from '../components/devices';
import { Sheet, Switch } from '../components/ui';
import { isUnavailable, roomSummary } from '../entity';
import { Icon, roomIconName } from '../icons';
import { linkProps } from '../router';
import { callService, useStore } from '../store';
import type { Entity, Room, SectionId } from '../types';
import { RoutineButton } from './Routines';

export const DEFAULT_SECTIONS: { id: SectionId; on: boolean }[] = [
  { id: 'routines', on: true }, { id: 'favorites', on: true }, { id: 'cameras', on: true }, { id: 'rooms', on: true },
];
export const SECTION_LABELS: Record<SectionId, string> = {
  routines: 'Routines', favorites: 'Favorites', cameras: 'Cameras', rooms: 'Rooms',
};

/** The person's section layout, tolerant of older or partial saved settings. */
export function resolveSections(saved: { id: SectionId; on: boolean }[] | undefined) {
  const known = (saved ?? []).filter((s) => s.id in SECTION_LABELS);
  const missing = DEFAULT_SECTIONS.filter((d) => !known.some((s) => s.id === d.id));
  return [...known, ...missing];
}

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export function RoomCard({ room, entities }: { room: Room; entities: Entity[] }) {
  const lit = entities.some((e) => e.domain === 'light' && e.state === 'on');
  return (
    <a className={`room-card${lit ? ' lit' : ''}`} {...linkProps(`/rooms/${encodeURIComponent(room.id)}`)}>
      <span className="tile-icon"><Icon name={roomIconName(room)} size={22} /></span>
      <span className="room-card-text">
        <strong>{room.name}</strong>
        <span className="muted">{roomSummary(entities)}</span>
      </span>
      <ChevronRight size={18} className="muted" />
    </a>
  );
}

function LightsSheet({ lights, onClose }: { lights: Entity[]; onClose: () => void }) {
  const controllable = lights.filter((e) => e.control);
  return (
    <Sheet title="Lights on" onClose={onClose}>
      <div className="stack">
        {lights.length === 0 && <p className="muted">All the lights are off.</p>}
        {lights.map((e) => (
          <div className="control-row" key={e.id}>
            <span>{e.name}</span>
            <Switch label={e.name} checked disabled={!e.control} onChange={() => callService(e, 'turn_off')} />
          </div>
        ))}
        {controllable.length > 1 && (
          <button className="btn primary" onClick={() => { controllable.forEach((e) => callService(e, 'turn_off')); onClose(); }}>
            Turn all off
          </button>
        )}
      </div>
    </Sheet>
  );
}

function StatusChips({ entities }: { entities: Entity[] }) {
  const [showLights, setShowLights] = useState(false);
  const lightsOn = entities.filter((e) => e.domain === 'light' && e.state === 'on');
  const locks = entities.filter((e) => e.domain === 'lock' && !isUnavailable(e));
  const unlocked = locks.filter((e) => e.state !== 'locked');
  const doors = entities.filter((e) => e.domain === 'cover' && e.category === 'security' && !isUnavailable(e));
  const openDoors = doors.filter((e) => e.state !== 'closed');
  const climate = entities.find((e) => e.domain === 'climate' && e.attrs.current_temperature != null);
  const playing = entities.filter((e) => e.domain === 'media_player' && e.state === 'playing');
  const alerts = entities.filter((e) => e.domain === 'binary_sensor' && e.state === 'on'
    && ['smoke', 'gas', 'carbon_monoxide', 'moisture'].includes(e.attrs.device_class));

  return (
    <div className="chips">
      {alerts.map((e) => <span key={e.id} className="chip alert"><Icon name="siren" size={16} /> {e.name}</span>)}
      <button className={`chip${lightsOn.length ? ' amber' : ''}`} onClick={() => setShowLights(true)}>
        <Icon name="lightbulb" size={16} /> {lightsOn.length ? `${lightsOn.length} light${lightsOn.length > 1 ? 's' : ''} on` : 'Lights off'}
      </button>
      {locks.length > 0 && (
        <span className={`chip${unlocked.length ? ' alert' : ' ok'}`}>
          <Icon name={unlocked.length ? 'lock-open' : 'lock'} size={16} />
          {unlocked.length === 0 ? 'Locked' : unlocked.length === 1 ? `${unlocked[0].name} unlocked` : `${unlocked.length} locks unlocked`}
        </span>
      )}
      {doors.length > 0 && openDoors.length > 0 && (
        <span className="chip alert"><Icon name="garage" size={16} /> {openDoors.length === 1 ? `${openDoors[0].name} open` : `${openDoors.length} doors open`}</span>
      )}
      {climate && <span className="chip"><Icon name="thermometer" size={16} /> {Math.round(climate.attrs.current_temperature)}° inside</span>}
      {playing.length > 0 && <span className="chip violet"><Icon name="music" size={16} /> {playing.length} playing</span>}
      {showLights && <LightsSheet lights={lightsOn} onClose={() => setShowLights(false)} />}
    </div>
  );
}

export function OfflineBanner() {
  const connection = useStore((s) => s.home?.connection);
  if (!connection || connection.connected) return null;
  return (
    <p className="banner" role="alert">
      <WifiOff size={18} />
      <span>{connection.error ?? 'Your home is offline.'}</span>
    </p>
  );
}

export function Home() {
  const home = useStore((s) => s.home)!;
  const me = useStore((s) => s.me)!;
  const entityMap = useStore((s) => s.entities);
  const favoriteIds = useFavorites();
  const entities = useMemo(() => Object.values(entityMap), [entityMap]);
  const favorites = favoriteIds.map((id) => entityMap[id]).filter(Boolean);
  const cameras = entities.filter((e) => e.domain === 'camera').sort((a, b) => a.name.localeCompare(b.name));
  const sections = resolveSections(me.prefs.sections).filter((s) => s.on);

  const render: Record<SectionId, () => React.ReactNode> = {
    routines: () => home.routines.length > 0 && (
      <section key="routines">
        <div className="section-head"><h2>Routines</h2><a {...linkProps('/routines')}>All</a></div>
        <div className="routine-strip">{home.routines.map((r) => <RoutineButton key={r.id} routine={r} />)}</div>
      </section>
    ),
    favorites: () => (
      <section key="favorites">
        <div className="section-head"><h2>Favorites</h2></div>
        {favorites.length ? <TileGrid entities={favorites} />
          : <p className="muted hint">Open any device and tap the star to pin it here.</p>}
      </section>
    ),
    cameras: () => cameras.length > 0 && (
      <section key="cameras">
        <div className="section-head"><h2>Cameras</h2></div>
        <div className="camera-strip">{cameras.map((e) => <CameraCard key={e.id} entity={e} />)}</div>
      </section>
    ),
    rooms: () => home.rooms.length > 0 && (
      <section key="rooms">
        <div className="section-head"><h2>Rooms</h2><a {...linkProps('/rooms')}>All devices</a></div>
        <div className="room-grid">
          {home.rooms.map((room) => <RoomCard key={room.id} room={room} entities={entities.filter((e) => e.room === room.id)} />)}
        </div>
      </section>
    ),
  };

  return (
    <div className="page">
      <header className="hero">
        <p className="muted">{home.household}</p>
        <h1>{greeting()}, {me.name.split(' ')[0]}</h1>
      </header>
      <OfflineBanner />
      {home.connection.mode === 'demo' && me.perms.admin && (
        <p className="banner soft">
          <span>You're exploring the demo home. <a {...linkProps('/settings/connection')}>Connect Home Assistant</a> to control your real devices.</span>
        </p>
      )}
      <StatusChips entities={entities} />
      {sections.map((s) => render[s.id]())}
      {entities.length === 0 && home.connection.connected && (
        <p className="muted hint">No devices to show yet. {me.perms.admin ? 'Add devices in Home Assistant and they will appear here.' : 'Ask a home admin to give you access.'}</p>
      )}
    </div>
  );
}
