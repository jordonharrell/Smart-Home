// Routines: one-tap (or scheduled) groups of device actions.
import { useMemo, useState } from 'react';
import { CalendarClock, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import { ColorPicker, Empty, Field, IconPicker, PageHeader, Sheet, Switch, confirm, useAction } from '../components/ui';
import { Icon, ROUTINE_ICON_CHOICES } from '../icons';
import { ACCENTS, loadHome, toast, toastError, useStore } from '../store';
import type { Entity, Room, Routine, RoutineAction, Schedule } from '../types';

// --- what a device can do inside a routine -------------------------------------
interface Preset {
  key: string; label: string; service: string; data?: Record<string, unknown>;
  input?: { field: string; min: number; max: number; step: number; fallback: number; unit: string };
}

function presetsFor(e: Entity): Preset[] {
  const onOff: Preset[] = [
    { key: 'on', label: 'Turn on', service: 'turn_on' },
    { key: 'off', label: 'Turn off', service: 'turn_off' },
  ];
  switch (e.domain) {
    case 'light':
      return [
        onOff[0],
        { key: 'dim', label: 'Turn on at…', service: 'turn_on', input: { field: 'brightness_pct', min: 1, max: 100, step: 1, fallback: 50, unit: '%' } },
        onOff[1],
      ];
    case 'switch': case 'input_boolean': case 'fan': case 'humidifier': return onOff;
    case 'climate': {
      const modes: string[] = e.attrs.hvac_modes ?? [];
      return [
        { key: 'temp', label: 'Set temperature to…', service: 'set_temperature', input: {
          field: 'temperature', min: e.attrs.min_temp ?? 45, max: e.attrs.max_temp ?? 95, step: e.attrs.target_temp_step ?? 1,
          fallback: e.attrs.temperature ?? 70, unit: '°',
        } },
        ...modes.map((m) => ({
          key: `mode:${m}`, label: m === 'off' ? 'Turn off' : `Set mode to ${m.replace('heat_cool', 'auto').replace('_', ' ')}`,
          service: 'set_hvac_mode', data: { hvac_mode: m },
        })),
      ];
    }
    case 'lock': return [{ key: 'lock', label: 'Lock', service: 'lock' }, { key: 'unlock', label: 'Unlock', service: 'unlock' }];
    case 'cover': return [{ key: 'close', label: 'Close', service: 'close_cover' }, { key: 'open', label: 'Open', service: 'open_cover' }];
    case 'media_player':
      return [
        { key: 'pause', label: 'Pause', service: 'media_pause' }, { key: 'play', label: 'Play', service: 'media_play' },
        { key: 'off', label: 'Turn off', service: 'turn_off' },
      ];
    case 'scene': case 'script': return [{ key: 'run', label: 'Run', service: 'turn_on' }];
    case 'vacuum': return [{ key: 'start', label: 'Start cleaning', service: 'start' }, { key: 'dock', label: 'Return to dock', service: 'return_to_base' }];
    case 'alarm_control_panel':
      return [
        { key: 'arm_home', label: 'Arm (home)', service: 'alarm_arm_home' }, { key: 'arm_away', label: 'Arm (away)', service: 'alarm_arm_away' },
        { key: 'arm_night', label: 'Arm (night)', service: 'alarm_arm_night' },
      ];
    default: return [];
  }
}

function matchPreset(presets: Preset[], action: RoutineAction): Preset | undefined {
  if (action.service === 'set_hvac_mode') return presets.find((p) => p.key === `mode:${action.data?.hvac_mode}`);
  if (action.service === 'turn_on' && action.data?.brightness_pct != null) return presets.find((p) => p.key === 'dim');
  return presets.find((p) => p.service === action.service && !p.input) ?? presets.find((p) => p.service === action.service);
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function scheduleText(s: Schedule | null): string | null {
  if (!s) return null;
  const [h, m] = s.time.split(':').map(Number);
  const time = new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = s.days.length === 7 ? 'every day'
    : s.days.join() === '1,2,3,4,5' ? 'weekdays'
      : s.days.join() === '0,6' ? 'weekends'
        : s.days.map((d) => DAYS[d]).join(', ');
  return `${time}, ${days}${s.enabled ? '' : ' (paused)'}`;
}

// --- running -------------------------------------------------------------------
async function runRoutine(routine: Routine) {
  const sensitive = routine.actions.some((a) => a.allowed && (a.service === 'unlock' || a.service === 'open_cover'));
  if (sensitive && !await confirm(`Run ${routine.name}? It unlocks or opens something.`, { confirmLabel: 'Run', danger: true })) return;
  try {
    const res = await api.post<{ done: number; total: number }>(`/api/routines/${routine.id}/run`);
    if (res.done === res.total) toast(`${routine.name} done`, 'ok');
    else toast(`${routine.name}: ${res.done} of ${res.total} actions ran`, res.done ? 'info' : 'error');
  } catch (err) { toastError(err); }
}

export function RoutineButton({ routine }: { routine: Routine }) {
  const [busy, setBusy] = useState(false);
  return (
    <button className="routine-btn" disabled={busy} style={{ '--routine': routine.color } as React.CSSProperties}
      onClick={async () => { setBusy(true); await runRoutine(routine); setBusy(false); }}>
      <span className="routine-icon"><Icon name={routine.icon} size={20} /></span>
      <span>{routine.name}</span>
    </button>
  );
}

// --- editor --------------------------------------------------------------------
interface DraftAction { entityId: string; presetKey: string; value: number | null }

function RoutineEditor({ routine, onClose }: { routine: Routine | null; onClose: () => void }) {
  const entityMap = useStore((s) => s.entities);
  const rooms = useStore((s) => s.home!.rooms);
  const timeZone = useStore((s) => s.home!.timeZone);
  const usable = useMemo(
    () => Object.values(entityMap).filter((e) => e.control && presetsFor(e).length > 0).sort((a, b) => a.name.localeCompare(b.name)),
    [entityMap],
  );

  const [name, setName] = useState(routine?.name ?? '');
  const [icon, setIcon] = useState(routine?.icon ?? 'sparkles');
  const [color, setColor] = useState(routine?.color ?? ACCENTS[0]);
  const [actions, setActions] = useState<DraftAction[]>(() => (routine?.actions ?? []).flatMap((a) => {
    const entity = a.entityId ? entityMap[a.entityId] : undefined;
    if (!entity) return [];
    const preset = matchPreset(presetsFor(entity), a);
    if (!preset) return [];
    return [{ entityId: entity.id, presetKey: preset.key, value: preset.input ? Number(a.data?.[preset.input.field] ?? preset.input.fallback) : null }];
  }));
  const dropped = (routine?.actions.length ?? 0) - actions.length;
  const [droppedAtStart] = useState(dropped);
  const [scheduled, setScheduled] = useState(!!routine?.schedule);
  const [time, setTime] = useState(routine?.schedule?.time ?? '21:00');
  const [days, setDays] = useState<number[]>(routine?.schedule?.days ?? [0, 1, 2, 3, 4, 5, 6]);
  const [enabled, setEnabled] = useState(routine?.schedule?.enabled ?? true);
  const { busy, error, run } = useAction();

  const update = (i: number, patch: Partial<DraftAction>) => setActions((list) => list.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const addDevice = (id: string) => {
    const entity = entityMap[id];
    if (!entity) return;
    const preset = presetsFor(entity)[entity.domain === 'light' ? 2 : 0];
    setActions((list) => [...list, { entityId: id, presetKey: preset.key, value: preset.input?.fallback ?? null }]);
  };

  const byRoom = (list: Entity[]): [Room | null, Entity[]][] => [
    ...rooms.map((r): [Room | null, Entity[]] => [r, list.filter((e) => e.room === r.id)]),
    [null, list.filter((e) => !rooms.some((r) => r.id === e.room))] as [Room | null, Entity[]],
  ].filter(([, l]) => l.length > 0) as [Room | null, Entity[]][];

  const save = () => run(async () => {
    const body = {
      name, icon, color,
      actions: actions.map((a) => {
        const preset = presetsFor(entityMap[a.entityId]).find((p) => p.key === a.presetKey)!;
        return { entityId: a.entityId, service: preset.service, data: { ...preset.data, ...(preset.input ? { [preset.input.field]: a.value } : {}) } };
      }),
      schedule: scheduled ? { time, days, enabled } : null,
    };
    if (routine) await api.patch(`/api/routines/${routine.id}`, body);
    else await api.post('/api/routines', body);
    await loadHome();
    onClose();
  });

  const remove = async () => {
    if (!routine || !await confirm(`Delete the routine “${routine.name}”?`, { confirmLabel: 'Delete', danger: true })) return;
    run(async () => { await api.del(`/api/routines/${routine.id}`); await loadHome(); onClose(); });
  };

  return (
    <Sheet title={routine ? 'Edit routine' : 'New routine'} onClose={onClose} wide>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Bedtime" required autoFocus={!routine} /></Field>
        <div className="field"><span className="field-label">Icon</span><IconPicker value={icon} choices={ROUTINE_ICON_CHOICES} onChange={setIcon} /></div>
        <div className="field"><span className="field-label">Color</span><ColorPicker value={color} colors={ACCENTS} onChange={setColor} /></div>

        <div className="field">
          <span className="field-label">What it does</span>
          {droppedAtStart > 0 && <p className="notice warn">{droppedAtStart} action{droppedAtStart > 1 ? 's' : ''} for devices that are no longer available will be removed when you save.</p>}
          {actions.length === 0 && <p className="muted">Add the devices this routine should control.</p>}
          <ul className="action-list">
            {actions.map((a, i) => {
              const entity = entityMap[a.entityId];
              const presets = presetsFor(entity);
              const preset = presets.find((p) => p.key === a.presetKey) ?? presets[0];
              return (
                <li key={i}>
                  <strong>{entity.name}</strong>
                  <select aria-label={`Action for ${entity.name}`} value={preset.key}
                    onChange={(e) => {
                      const next = presets.find((p) => p.key === e.target.value)!;
                      update(i, { presetKey: next.key, value: next.input?.fallback ?? null });
                    }}>
                    {presets.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                  </select>
                  {preset.input && (
                    <span className="action-value">
                      <input type="number" aria-label="Value" min={preset.input.min} max={preset.input.max} step={preset.input.step}
                        value={a.value ?? preset.input.fallback} onChange={(e) => update(i, { value: Number(e.target.value) })} required />
                      {preset.input.unit}
                    </span>
                  )}
                  <button type="button" className="icon-btn" aria-label={`Remove ${entity.name}`}
                    onClick={() => setActions((list) => list.filter((_, j) => j !== i))}><Trash2 size={18} /></button>
                </li>
              );
            })}
          </ul>
          <select aria-label="Add a device" value="" onChange={(e) => addDevice(e.target.value)}>
            <option value="">+ Add a device…</option>
            {byRoom(usable).map(([room, list]) => (
              <optgroup key={room?.id ?? 'other'} label={room?.name ?? 'Other'}>
                {list.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </optgroup>
            ))}
          </select>
        </div>

        <div className="card stack">
          <div className="control-row">
            <span><strong>Run on a schedule</strong><br /><span className="muted small">Runs by itself at a set time.</span></span>
            <Switch label="Run on a schedule" checked={scheduled} onChange={setScheduled} />
          </div>
          {scheduled && (
            <>
              <Field label="Time" hint={`In your home's time zone (${timeZone.replaceAll('_', ' ')}).`}>
                <input type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
              </Field>
              <div className="field">
                <span className="field-label">Days</span>
                <div className="day-picker">
                  {DAYS.map((d, i) => (
                    <button key={d} type="button" aria-pressed={days.includes(i)} className={days.includes(i) ? 'on' : ''}
                      onClick={() => setDays((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i].sort()))}>{d}</button>
                  ))}
                </div>
              </div>
              <div className="control-row"><span>Schedule active</span><Switch label="Schedule active" checked={enabled} onChange={setEnabled} /></div>
            </>
          )}
        </div>

        {error && <p className="error" role="alert">{error}</p>}
        <div className="row end">
          {routine && <button type="button" className="btn danger-text" disabled={busy} onClick={remove}>Delete</button>}
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || actions.length === 0 || (scheduled && days.length === 0)}>Save</button>
        </div>
      </form>
    </Sheet>
  );
}

// --- page ----------------------------------------------------------------------
export function Routines() {
  const routines = useStore((s) => s.home!.routines);
  const canManage = useStore((s) => s.me!.perms.manageRoutines);
  const [editing, setEditing] = useState<Routine | 'new' | null>(null);

  return (
    <div className="page">
      <PageHeader
        title="Routines" subtitle="Do several things with one tap, or on a schedule."
        actions={canManage && <button className="btn primary" onClick={() => setEditing('new')}><Plus size={18} /> New</button>}
      />
      {routines.length === 0 && (
        <Empty icon="sparkles" title="No routines yet">
          {canManage ? 'Create one like “Bedtime” to turn off the lights and lock the doors together.' : 'Routines created by your home admins will show up here.'}
        </Empty>
      )}
      <div className="routine-list">
        {routines.map((r) => {
          const allowed = r.actions.filter((a) => a.allowed).length;
          return (
            <article className="routine-card" key={r.id} style={{ '--routine': r.color } as React.CSSProperties}>
              <span className="routine-icon large"><Icon name={r.icon} size={24} /></span>
              <div className="grow">
                <h3>{r.name}</h3>
                <p className="muted">
                  {r.actions.slice(0, 3).map((a) => a.name).join(', ')}
                  {r.actions.length > 3 && ` +${r.actions.length - 3} more`}
                </p>
                {r.schedule && <p className="muted small schedule"><CalendarClock size={14} /> {scheduleText(r.schedule)}</p>}
                {allowed < r.actions.length && <p className="muted small">You can run {allowed} of its {r.actions.length} actions.</p>}
              </div>
              {canManage && <button className="icon-btn" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}><Pencil size={18} /></button>}
              <button className="btn primary" onClick={() => runRoutine(r)} aria-label={`Run ${r.name}`}><Play size={16} /> Run</button>
            </article>
          );
        })}
      </div>
      {editing && <RoutineEditor routine={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
