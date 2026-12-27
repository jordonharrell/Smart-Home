// Device tiles and the detail sheet with full controls for each device type.
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  ChevronDown, ChevronUp, Minus, MoreHorizontal, Pause, Play, Plus, Power, SkipBack, SkipForward, Square, Star,
  Volume2, VolumeX,
} from 'lucide-react';
import { api } from '../api';
import {
  brightnessPct, defaultFavorites, isActive, isUnavailable, primaryAction, roomName, round, stateLabel,
  supportsBrightness, supportsColor, supportsColorTemp, tone, type Action,
} from '../entity';
import { DEVICE_ICON_CHOICES, EntityIcon } from '../icons';
import { callService, getState, savePrefs, useStore } from '../store';
import type { Entity } from '../types';
import { Field, IconPicker, Segmented, Sheet, Slider, Switch, confirm, useAction } from './ui';

// --- which device sheet is open ---------------------------------------------
let openId: string | null = null;
const openListeners = new Set<() => void>();
export function openDevice(id: string | null) {
  openId = id;
  openListeners.forEach((fn) => fn());
}
const useOpenId = () => useSyncExternalStore(
  (fn) => { openListeners.add(fn); return () => openListeners.delete(fn); },
  () => openId,
);

async function perform(entity: Entity, action: Action) {
  if (action.confirm && !await confirm(action.confirm, { confirmLabel: 'Yes', danger: true })) return;
  callService(entity, action.service, action.data);
}

// --- favorites ----------------------------------------------------------------
export function useFavorites(): string[] {
  const saved = useStore((s) => s.me?.prefs.favorites);
  const entities = useStore((s) => s.entities);
  return saved ?? defaultFavorites(Object.values(entities));
}

function toggleFavorite(id: string) {
  const { me, entities } = getState();
  const current = me?.prefs.favorites ?? defaultFavorites(Object.values(entities));
  savePrefs({ favorites: current.includes(id) ? current.filter((x) => x !== id) : [...current, id] });
}

// --- tile ---------------------------------------------------------------------
export function DeviceTile({ entity }: { entity: Entity }) {
  const action = primaryAction(entity);
  const active = isActive(entity);
  const offline = isUnavailable(entity);
  const onMain = () => (action ? perform(entity, action) : openDevice(entity.id));
  return (
    <div className={`tile tone-${tone(entity)}${active ? ' active' : ''}${offline ? ' offline' : ''}`}>
      <button
        className="tile-main" onClick={onMain}
        aria-label={`${entity.name}, ${stateLabel(entity)}${action ? '' : '. Open details'}`}
        aria-pressed={action ? active : undefined}
      >
        <span className="tile-icon"><EntityIcon entity={entity} /></span>
        <span className="tile-name">{entity.name}</span>
        <span className="tile-state">{stateLabel(entity)}</span>
      </button>
      <button className="tile-more" onClick={() => openDevice(entity.id)} aria-label={`More controls for ${entity.name}`}>
        <MoreHorizontal size={18} />
      </button>
    </div>
  );
}

export function TileGrid({ entities }: { entities: Entity[] }) {
  return <div className="tile-grid">{entities.map((e) => <DeviceTile key={e.id} entity={e} />)}</div>;
}

/** Compact one-line row, used for sensors. */
export function SensorRow({ entity }: { entity: Entity }) {
  return (
    <button className={`sensor-row tone-${tone(entity)}${isActive(entity) ? ' active' : ''}`} onClick={() => openDevice(entity.id)}>
      <span className="tile-icon small"><EntityIcon entity={entity} size={16} /></span>
      <span className="grow">{entity.name}</span>
      <span className="num">{stateLabel(entity)}</span>
    </button>
  );
}

// --- camera -------------------------------------------------------------------
/** A camera picture that refreshes itself. Frames are swapped only once loaded, so it never flickers. */
export function CameraView({ entity, intervalMs }: { entity: Entity; intervalMs: number }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const load = () => {
      if (document.visibilityState !== 'visible') { timer = window.setTimeout(load, 1000); return; }
      const url = `/api/camera/${encodeURIComponent(entity.id)}/snapshot?t=${Date.now()}`;
      const img = new Image();
      img.onload = () => { if (!stopped) { setSrc(url); setFailed(false); timer = window.setTimeout(load, intervalMs); } };
      img.onerror = () => { if (!stopped) { setFailed(true); timer = window.setTimeout(load, Math.max(intervalMs, 5000)); } };
      img.src = url;
    };
    load();
    return () => { stopped = true; clearTimeout(timer); };
  }, [entity.id, intervalMs]);

  return (
    <div className="camera-frame">
      {src ? <img src={src} alt={`${entity.name} camera`} /> : <div className="camera-wait">{failed ? 'Camera is not responding' : 'Loading…'}</div>}
      {src && failed && <span className="camera-stale">Reconnecting…</span>}
    </div>
  );
}

export function CameraCard({ entity }: { entity: Entity }) {
  return (
    <button className="camera-card" onClick={() => openDevice(entity.id)} aria-label={`Open ${entity.name} camera`}>
      <CameraView entity={entity} intervalMs={10_000} />
      <span className="camera-name">{entity.name}</span>
    </button>
  );
}

// --- detail controls ------------------------------------------------------------
const COLORS: [string, [number, number, number]][] = [
  ['Warm', [255, 166, 87]], ['Red', [255, 64, 64]], ['Pink', [255, 105, 180]], ['Purple', [160, 90, 255]],
  ['Blue', [70, 130, 255]], ['Aqua', [60, 220, 220]], ['Green', [70, 220, 110]], ['Yellow', [255, 221, 51]],
];

function Stepper({ label, value, unit, onStep, disabled }: {
  label: string; value: number | null; unit: string; onStep: (dir: 1 | -1) => void; disabled?: boolean;
}) {
  return (
    <div className="stepper">
      <button className="round-btn" onClick={() => onStep(-1)} disabled={disabled} aria-label={`Lower ${label}`}><Minus size={22} /></button>
      <div className="stepper-value">
        <span className="big num">{value != null ? round(value) : '–'}<small>{unit}</small></span>
        <span className="muted">{label}</span>
      </div>
      <button className="round-btn" onClick={() => onStep(1)} disabled={disabled} aria-label={`Raise ${label}`}><Plus size={22} /></button>
    </div>
  );
}

function Controls({ entity: e }: { entity: Entity }) {
  const unit = useStore((s) => s.home?.temperatureUnit ?? '°');
  const a = e.attrs;
  const off = !e.control || isUnavailable(e);
  const send = (service: string, data?: Record<string, unknown>) => callService(e, service, data);
  const power = (
    <div className="control-row">
      <span>Power</span>
      <Switch label={`${e.name} power`} checked={e.state === 'on'} disabled={off} onChange={(on) => send(on ? 'turn_on' : 'turn_off')} />
    </div>
  );

  switch (e.domain) {
    case 'light':
      return (
        <>
          {power}
          {supportsBrightness(e) && (
            <Slider label="Brightness" min={1} max={100} value={e.state === 'on' ? brightnessPct(e) ?? 100 : 1}
              format={(v) => `${v}%`} disabled={off} onCommit={(v) => send('turn_on', { brightness_pct: v })} />
          )}
          {supportsColorTemp(e) && (
            <Slider label="Warmth" className="warmth" min={a.min_color_temp_kelvin ?? 2000} max={a.max_color_temp_kelvin ?? 6500} step={50}
              value={a.color_temp_kelvin ?? 3000} format={(v) => (v < 3000 ? 'Warm' : v < 4500 ? 'Neutral' : 'Cool')}
              disabled={off} onCommit={(v) => send('turn_on', { color_temp_kelvin: v })} />
          )}
          {supportsColor(e) && (
            <div className="swatches" role="group" aria-label="Color">
              {COLORS.map(([name, rgb]) => (
                <button key={name} disabled={off} aria-label={name} title={name} style={{ background: `rgb(${rgb.join(',')})` }}
                  className={a.color_mode !== 'color_temp' && String(a.rgb_color) === String(rgb) ? 'on' : ''}
                  onClick={() => send('turn_on', { rgb_color: rgb })} />
              ))}
            </div>
          )}
        </>
      );

    case 'switch': case 'input_boolean':
      return power;

    case 'fan':
      return (
        <>
          {power}
          {a.percentage != null && (
            <Slider label="Speed" value={e.state === 'on' ? a.percentage : 0} format={(v) => `${v}%`} disabled={off}
              onCommit={(v) => send('set_percentage', { percentage: v })} />
          )}
          {a.oscillating != null && (
            <div className="control-row">
              <span>Oscillate</span>
              <Switch label="Oscillate" checked={!!a.oscillating} disabled={off} onChange={(on) => send('oscillate', { oscillating: on })} />
            </div>
          )}
        </>
      );

    case 'humidifier':
      return (
        <>
          {power}
          {a.humidity != null && (
            <Slider label="Target humidity" value={a.humidity} format={(v) => `${v}%`} disabled={off}
              onCommit={(v) => send('set_humidity', { humidity: v })} />
          )}
        </>
      );

    case 'climate': {
      const step = a.target_temp_step ?? 1;
      const clamp = (v: number) => Math.min(a.max_temp ?? 95, Math.max(a.min_temp ?? 45, v));
      const dual = a.target_temp_low != null && a.target_temp_high != null && a.temperature == null;
      const modes: string[] = a.hvac_modes ?? [];
      const modeLabel = (m: string) => ({ heat_cool: 'Auto', fan_only: 'Fan', dry: 'Dry' } as Record<string, string>)[m] ?? m.charAt(0).toUpperCase() + m.slice(1);
      return (
        <>
          {a.current_temperature != null && (
            <p className="climate-now">
              Now <strong className="num">{round(a.current_temperature)}{unit}</strong>
              {a.current_humidity != null && <> · {round(a.current_humidity)}% humidity</>}
              {a.hvac_action && a.hvac_action !== 'off' && <> · {a.hvac_action}</>}
            </p>
          )}
          {e.state !== 'off' && !dual && (
            <Stepper label="Target" unit="°" value={a.temperature ?? null} disabled={off || a.temperature == null}
              onStep={(dir) => send('set_temperature', { temperature: clamp(a.temperature + dir * step) })} />
          )}
          {e.state !== 'off' && dual && (
            <>
              <Stepper label="Heat to" unit="°" value={a.target_temp_low} disabled={off}
                onStep={(dir) => send('set_temperature', { target_temp_low: clamp(a.target_temp_low + dir * step), target_temp_high: a.target_temp_high })} />
              <Stepper label="Cool to" unit="°" value={a.target_temp_high} disabled={off}
                onStep={(dir) => send('set_temperature', { target_temp_low: a.target_temp_low, target_temp_high: clamp(a.target_temp_high + dir * step) })} />
            </>
          )}
          {modes.length > 0 && (
            <div className="control-block">
              <span className="muted">Mode</span>
              {modes.length <= 4 ? (
                <Segmented label="Mode" value={e.state} disabled={off} options={modes.map((m) => ({ value: m, label: modeLabel(m) }))}
                  onChange={(m) => send('set_hvac_mode', { hvac_mode: m })} />
              ) : (
                <select aria-label="Mode" value={e.state} disabled={off} onChange={(ev) => send('set_hvac_mode', { hvac_mode: ev.target.value })}>
                  {modes.map((m) => <option key={m} value={m}>{modeLabel(m)}</option>)}
                </select>
              )}
            </div>
          )}
          {Array.isArray(a.fan_modes) && a.fan_modes.length > 1 && a.fan_modes.length <= 5 && a.fan_mode && (
            <div className="control-block">
              <span className="muted">Fan</span>
              <Segmented label="Fan" value={a.fan_mode} disabled={off}
                options={a.fan_modes.map((m: string) => ({ value: m, label: m.charAt(0).toUpperCase() + m.slice(1) }))}
                onChange={(m) => send('set_fan_mode', { fan_mode: m })} />
            </div>
          )}
        </>
      );
    }

    case 'lock': {
      const locked = e.state === 'locked';
      return (
        <div className="button-pair">
          <button className={`btn big${locked ? ' primary' : ''}`} disabled={off || locked} onClick={() => send('lock')}>Lock</button>
          <button className={`btn big${!locked ? ' danger' : ''}`} disabled={off || e.state === 'unlocked'}
            onClick={() => perform(e, { service: 'unlock', confirm: `Unlock ${e.name}?` })}>Unlock</button>
        </div>
      );
    }

    case 'cover': {
      const sensitive = e.category === 'security';
      return (
        <>
          <div className="button-trio">
            <button className="btn big" aria-label={`Open ${e.name}`} disabled={off || (e.state === 'open' && (a.current_position ?? 100) === 100)}
              onClick={() => perform(e, { service: 'open_cover', confirm: sensitive ? `Open ${e.name}?` : undefined })}>
              <ChevronUp size={20} /> Open
            </button>
            <button className="btn big" disabled={off} onClick={() => send('stop_cover')} aria-label={`Stop ${e.name}`}><Square size={16} /></button>
            <button className="btn big" aria-label={`Close ${e.name}`} disabled={off || e.state === 'closed'} onClick={() => send('close_cover')}>
              <ChevronDown size={20} /> Close
            </button>
          </div>
          {a.current_position != null && !sensitive && (
            <Slider label="Position" value={a.current_position} format={(v) => `${v}% open`} disabled={off}
              onCommit={(v) => send('set_cover_position', { position: v })} />
          )}
        </>
      );
    }

    case 'media_player': {
      const isOff = e.state === 'off' || e.state === 'standby';
      return (
        <>
          {(a.media_title || a.app_name) && !isOff && (
            <p className="now-playing"><strong>{a.media_title ?? a.app_name}</strong>{a.media_artist && <span className="muted"> · {a.media_artist}</span>}</p>
          )}
          <div className="transport">
            <button className="round-btn" disabled={off || isOff} onClick={() => send('media_previous_track')} aria-label="Previous"><SkipBack size={20} /></button>
            <button className="round-btn large" disabled={off || isOff} aria-label={e.state === 'playing' ? 'Pause' : 'Play'}
              onClick={() => send(e.state === 'playing' ? 'media_pause' : 'media_play')}>
              {e.state === 'playing' ? <Pause size={26} /> : <Play size={26} />}
            </button>
            <button className="round-btn" disabled={off || isOff} onClick={() => send('media_next_track')} aria-label="Next"><SkipForward size={20} /></button>
          </div>
          {a.volume_level != null && (
            <div className="volume-row">
              <button className="icon-btn" disabled={off} aria-label={a.is_volume_muted ? 'Unmute' : 'Mute'}
                onClick={() => send('volume_mute', { is_volume_muted: !a.is_volume_muted })}>
                {a.is_volume_muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
              </button>
              <Slider label="Volume" value={Math.round(a.volume_level * 100)} format={(v) => `${v}%`} disabled={off}
                onCommit={(v) => send('volume_set', { volume_level: v / 100 })} />
            </div>
          )}
          {Array.isArray(a.source_list) && a.source_list.length > 0 && (
            <Field label="Source">
              <select value={a.source ?? ''} disabled={off} onChange={(ev) => send('select_source', { source: ev.target.value })}>
                {!a.source && <option value="">Choose…</option>}
                {a.source_list.map((s: string) => <option key={s}>{s}</option>)}
              </select>
            </Field>
          )}
          <button className="btn" disabled={off} onClick={() => send(isOff ? 'turn_on' : 'turn_off')}>
            <Power size={16} /> {isOff ? 'Turn on' : 'Turn off'}
          </button>
        </>
      );
    }

    case 'camera':
      return <CameraView entity={e} intervalMs={2000} />;

    case 'alarm_control_panel':
      return <AlarmControls entity={e} disabled={off} />;

    case 'vacuum':
      return (
        <div className="button-trio">
          <button className="btn big primary" disabled={off || e.state === 'cleaning'} onClick={() => send('start')}>Start</button>
          <button className="btn big" disabled={off || e.state !== 'cleaning'} onClick={() => send('pause')}>Pause</button>
          <button className="btn big" disabled={off || e.state === 'docked'} onClick={() => send('return_to_base')}>Dock</button>
        </div>
      );

    case 'scene': case 'script':
      return <button className="btn big primary" disabled={off} onClick={() => send('turn_on')}>Run now</button>;

    default:
      return <p className="big-value num">{stateLabel(e)}</p>;
  }
}

function AlarmControls({ entity: e, disabled }: { entity: Entity; disabled: boolean }) {
  const [code, setCode] = useState('');
  const needsCode = !!e.attrs.code_format;
  const send = (service: string) => {
    callService(e, service, needsCode && code ? { code } : {});
    setCode('');
  };
  return (
    <>
      {needsCode && (
        <Field label="Code">
          <input type="password" inputMode={e.attrs.code_format === 'number' ? 'numeric' : 'text'} autoComplete="off"
            value={code} onChange={(ev) => setCode(ev.target.value)} disabled={disabled} />
        </Field>
      )}
      <div className="button-pair">
        <button className="btn big" disabled={disabled || e.state === 'armed_home'} onClick={() => send('alarm_arm_home')}>Arm home</button>
        <button className="btn big" disabled={disabled || e.state === 'armed_away'} onClick={() => send('alarm_arm_away')}>Arm away</button>
        <button className="btn big" disabled={disabled || e.state === 'armed_night'} onClick={() => send('alarm_arm_night')}>Arm night</button>
        <button className="btn big danger" disabled={disabled || e.state === 'disarmed'} onClick={() => send('alarm_disarm')}>Disarm</button>
      </div>
    </>
  );
}

// --- admin: edit a device -------------------------------------------------------
export function DeviceEditor({ entity, onDone }: { entity: Entity; onDone: () => void }) {
  const rooms = useStore((s) => s.home?.rooms ?? []);
  const [name, setName] = useState(entity.name);
  const [icon, setIcon] = useState<string | null>(entity.icon);
  const [roomId, setRoomId] = useState(entity.room ?? '');
  const { busy, error, run } = useAction();
  const save = (extra: Record<string, unknown> = {}) => run(async () => {
    await api.patch(`/api/admin/devices/${encodeURIComponent(entity.id)}`, { name, icon, roomId: roomId || null, ...extra });
    onDone();
  });
  return (
    <form className="stack" onSubmit={(ev) => { ev.preventDefault(); save(); }}>
      <Field label="Name"><input value={name} maxLength={60} onChange={(ev) => setName(ev.target.value)} required /></Field>
      <Field label="Room">
        <select value={roomId} onChange={(ev) => setRoomId(ev.target.value)}>
          <option value="">No room</option>
          {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </Field>
      <div className="field">
        <span className="field-label">Icon</span>
        <IconPicker value={icon} choices={DEVICE_ICON_CHOICES} onChange={setIcon} />
        {icon && <button type="button" className="link-btn" onClick={() => setIcon(null)}>Use the default icon</button>}
      </div>
      {error && <p className="error">{error}</p>}
      <div className="row end">
        <button type="button" className="btn danger-text" disabled={busy}
          onClick={async () => {
            if (await confirm(`Hide ${entity.name} from everyone? You can bring it back in Settings › Devices.`, { confirmLabel: 'Hide', danger: true })) {
              if (await save({ hidden: true })) openDevice(null);
            }
          }}>
          Hide device
        </button>
        <span className="grow" />
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
        <button className="btn primary" disabled={busy}>Save</button>
      </div>
    </form>
  );
}

// --- detail sheet ---------------------------------------------------------------
export function DeviceSheetHost() {
  const id = useOpenId();
  const entity = useStore((s) => (id ? s.entities[id] : undefined));
  const rooms = useStore((s) => s.home?.rooms ?? []);
  const isAdmin = useStore((s) => !!s.me?.perms.admin);
  const favorites = useFavorites();
  const [editing, setEditing] = useState(false);
  useEffect(() => { setEditing(false); }, [id]);
  useEffect(() => { if (id && !entity) openDevice(null); }, [id, entity]);
  if (!id || !entity) return null;

  const starred = favorites.includes(entity.id);
  return (
    <Sheet
      title={entity.name}
      onClose={() => openDevice(null)}
      headerExtra={
        <button className={`icon-btn star${starred ? ' on' : ''}`} aria-pressed={starred}
          aria-label={starred ? 'Remove from favorites' : 'Add to favorites'}
          onClick={() => toggleFavorite(entity.id)}>
          <Star size={20} fill={starred ? 'currentColor' : 'none'} />
        </button>
      }
    >
      {editing ? <DeviceEditor entity={entity} onDone={() => setEditing(false)} /> : (
        <div className="stack device-detail">
          <div className={`device-status tone-${tone(entity)}${isActive(entity) ? ' active' : ''}`}>
            <span className="tile-icon"><EntityIcon entity={entity} size={26} /></span>
            <div>
              <strong>{stateLabel(entity)}</strong>
              <span className="muted">{roomName(rooms, entity.room)}</span>
            </div>
          </div>
          {isUnavailable(entity) && entity.state === 'unavailable' && (
            <p className="notice">This device is offline. Check that it has power and is connected.</p>
          )}
          <Controls entity={entity} />
          {!entity.control && entity.category !== 'sensors' && entity.domain !== 'camera' && (
            <p className="notice">You can see this device but not control it.</p>
          )}
          {isAdmin && <button className="link-btn" onClick={() => setEditing(true)}>Rename, move or hide this device</button>}
        </div>
      )}
    </Sheet>
  );
}
