// Admin: people, invite links, and what each role is allowed to do.
import { useEffect, useState } from 'react';
import { Copy, Pencil, Plus, Share2, Trash2 } from 'lucide-react';
import { api } from '../api';
import { Avatar, Field, PageHeader, Segmented, Sheet, Switch, confirm, useAction } from '../components/ui';
import { toast, toastError, useStore } from '../store';
import type { FamilyUser, Invite, Level, Perms, Role } from '../types';

interface FamilyData { users: FamilyUser[]; roles: Role[]; invites: Invite[] }

const inviteUrl = (token: string) => `${location.origin}/join/${token}`;

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Link copied', 'ok');
  } catch {
    // Clipboard access needs https; fall back to showing the link to copy by hand.
    window.prompt('Copy this link:', text);
  }
}

function PersonSheet({ user, roles, isSelf, onClose, onChanged }: {
  user: FamilyUser; roles: Role[]; isSelf: boolean; onClose: () => void; onChanged: () => void;
}) {
  const [name, setName] = useState(user.name);
  const [roleId, setRoleId] = useState(user.roleId);
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  const patch = (body: Record<string, unknown>, message: string) => run(async () => {
    await api.patch(`/api/admin/users/${user.id}`, body);
    toast(message, 'ok');
    onChanged();
  });
  return (
    <Sheet title={user.name} onClose={onClose}>
      <div className="stack">
        <form className="stack" onSubmit={(e) => { e.preventDefault(); patch({ name, roleId }, 'Saved').then((ok) => ok && onClose()); }}>
          <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required /></Field>
          <Field label="Role" hint="The role decides which rooms and devices this person can see and control.">
            <select value={roleId} onChange={(e) => setRoleId(e.target.value)}>
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          <div className="row end"><button className="btn primary" disabled={busy}>Save</button></div>
        </form>
        <form className="card stack" onSubmit={(e) => {
          e.preventDefault();
          patch({ password }, `Password reset for ${user.name}`).then((ok) => ok && setPassword(''));
        }}>
          <Field label="Reset password" hint={`Sets a new password and signs ${isSelf ? 'your other devices' : user.name} out.`}>
            <input type="text" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} autoComplete="off" placeholder="New password" required />
          </Field>
          <div className="row end"><button className="btn" disabled={busy}>Reset password</button></div>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        {!isSelf && (
          <div className="row">
            <button className="btn" disabled={busy}
              onClick={() => patch({ disabled: !user.disabled }, user.disabled ? `${user.name} can sign in again` : `${user.name} is paused`).then((ok) => ok && onClose())}>
              {user.disabled ? 'Allow sign-in again' : 'Pause access'}
            </button>
            <span className="grow" />
            <button className="btn danger-text" disabled={busy} onClick={async () => {
              if (!await confirm(`Remove ${user.name} from this home? They will be signed out everywhere.`, { confirmLabel: 'Remove', danger: true })) return;
              run(async () => { await api.del(`/api/admin/users/${user.id}`); onChanged(); onClose(); });
            }}>
              <Trash2 size={16} /> Remove
            </button>
          </div>
        )}
      </div>
    </Sheet>
  );
}

function AddSheet({ roles, onClose, onChanged }: { roles: Role[]; onClose: () => void; onChanged: () => void }) {
  const [mode, setMode] = useState<'invite' | 'create'>('invite');
  const [roleId, setRoleId] = useState(roles.find((r) => r.id === 'adult')?.id ?? roles[0].id);
  const [label, setLabel] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  const household = useStore((s) => s.home!.household);

  const rolePicker = (
    <Field label="Role">
      <select value={roleId} onChange={(e) => setRoleId(e.target.value)}>
        {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
    </Field>
  );

  if (link) {
    return (
      <Sheet title="Invite link ready" onClose={onClose}>
        <div className="stack">
          <p>Send this link to the person you're inviting. It works once and expires in 7 days.</p>
          <input readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Invite link" />
          <div className="row end">
            {'share' in navigator && (
              <button className="btn" onClick={() => navigator.share({ title: `Join ${household}`, url: link }).catch(() => {})}><Share2 size={16} /> Share</button>
            )}
            <button className="btn primary" onClick={() => copy(link)}><Copy size={16} /> Copy link</button>
          </div>
          <p className="muted small">The link only opens for someone who can reach this app, for example on your home Wi-Fi.</p>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title="Add someone" onClose={onClose}>
      <div className="stack">
        <Segmented label="How to add" value={mode} onChange={setMode}
          options={[{ value: 'invite', label: 'Send an invite link' }, { value: 'create', label: 'Create their account' }]} />
        {mode === 'invite' ? (
          <form className="stack" onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const res = await api.post<{ invite: Invite }>('/api/admin/invites', { roleId, label });
              setLink(inviteUrl(res.invite.token));
              onChanged();
            });
          }}>
            <p className="muted">They choose their own username and password.</p>
            {rolePicker}
            <Field label="Who is it for? (optional)"><input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} placeholder="Grandma" /></Field>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="row end"><button className="btn primary" disabled={busy}>Create invite link</button></div>
          </form>
        ) : (
          <form className="stack" onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await api.post('/api/admin/users', { name, username, password, roleId });
              toast(`${name} added`, 'ok');
              onChanged();
              onClose();
            });
          }}>
            <p className="muted">Handy for kids: you pick the sign-in details and enter them on their device.</p>
            <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required /></Field>
            <Field label="Username"><input value={username} onChange={(e) => setUsername(e.target.value.trim())} autoCapitalize="none" spellCheck={false} maxLength={30} required /></Field>
            <Field label="Password" hint="At least 8 characters."><input type="text" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} autoComplete="off" required /></Field>
            {rolePicker}
            {error && <p className="error" role="alert">{error}</p>}
            <div className="row end"><button className="btn primary" disabled={busy}>Add person</button></div>
          </form>
        )}
      </div>
    </Sheet>
  );
}

const LEVEL_OPTIONS: { value: Level; label: string }[] = [
  { value: 'control', label: 'Control' }, { value: 'view', label: 'View' }, { value: 'none', label: 'Hidden' },
];

// Nothing to control on these, so the choice is just visible or hidden.
const VIEW_ONLY = new Set(['sensors', 'cameras']);

function RoleSheet({ role, onClose, onChanged }: { role: Role | null; onClose: () => void; onChanged: () => void }) {
  const categories = useStore((s) => s.home!.categories);
  const rooms = useStore((s) => s.home!.rooms);
  const [name, setName] = useState(role?.name ?? '');
  const [perms, setPerms] = useState<Perms>(role?.perms ?? {
    admin: false, manageRoutines: false, viewActivity: false, rooms: 'all',
    categories: Object.fromEntries(categories.map((c) => [c.id, c.id === 'lights' || c.id === 'plugs' ? 'control' : 'none'])),
  });
  const { busy, error, run } = useAction();
  const lockedAdmin = role?.id === 'admin';
  const full = perms.admin;

  const save = () => run(async () => {
    if (role) await api.patch(`/api/admin/roles/${role.id}`, { name, perms });
    else await api.post('/api/admin/roles', { name, perms });
    toast('Role saved', 'ok');
    onChanged();
    onClose();
  });

  const toggleRoom = (id: string) => {
    const current = perms.rooms === 'all' ? rooms.map((r) => r.id) : perms.rooms;
    setPerms({ ...perms, rooms: current.includes(id) ? current.filter((x) => x !== id) : [...current, id] });
  };

  return (
    <Sheet title={role ? `${role.name} role` : 'New role'} onClose={onClose} wide>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Role name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} placeholder="Babysitter" required /></Field>

        <div className="card stack">
          <div className="control-row">
            <span><strong>Admin</strong><br /><span className="muted small">Full access, plus managing family, devices and settings.</span></span>
            <Switch label="Admin" checked={perms.admin} disabled={lockedAdmin} onChange={(admin) => setPerms({ ...perms, admin })} />
          </div>
          <div className="control-row">
            <span><strong>Create and edit routines</strong></span>
            <Switch label="Create and edit routines" checked={full || perms.manageRoutines} disabled={full} onChange={(v) => setPerms({ ...perms, manageRoutines: v })} />
          </div>
          <div className="control-row">
            <span><strong>See the activity log</strong></span>
            <Switch label="See the activity log" checked={full || perms.viewActivity} disabled={full} onChange={(v) => setPerms({ ...perms, viewActivity: v })} />
          </div>
        </div>

        {!full && (
          <>
            <div className="field">
              <span className="field-label">Devices</span>
              <ul className="perm-list">
                {categories.map((c) => (
                  <li key={c.id}>
                    <span>{c.label}</span>
                    <Segmented label={c.label}
                      value={VIEW_ONLY.has(c.id) && perms.categories[c.id] === 'control' ? 'view' : perms.categories[c.id] ?? 'none'}
                      options={VIEW_ONLY.has(c.id) ? LEVEL_OPTIONS.filter((o) => o.value !== 'control') : LEVEL_OPTIONS}
                      onChange={(level) => setPerms({ ...perms, categories: { ...perms.categories, [c.id]: level } })} />
                  </li>
                ))}
              </ul>
            </div>

            <div className="field">
              <span className="field-label">Rooms</span>
              <div className="control-row">
                <span>All rooms, including new ones</span>
                <Switch label="All rooms" checked={perms.rooms === 'all'}
                  onChange={(all) => setPerms({ ...perms, rooms: all ? 'all' : rooms.map((r) => r.id) })} />
              </div>
              {perms.rooms !== 'all' && (
                <div className="check-grid">
                  {rooms.map((r) => (
                    <label key={r.id} className="check">
                      <input type="checkbox" checked={perms.rooms.includes(r.id)} onChange={() => toggleRoom(r.id)} /> {r.name}
                    </label>
                  ))}
                </div>
              )}
              {perms.rooms !== 'all' && <span className="field-hint">Devices that aren't in a room stay hidden for this role.</span>}
            </div>
          </>
        )}

        {error && <p className="error" role="alert">{error}</p>}
        <div className="row end">
          {role && !role.builtin && (
            <button type="button" className="btn danger-text" disabled={busy} onClick={async () => {
              if (!await confirm(`Delete the ${role.name} role?`, { confirmLabel: 'Delete', danger: true })) return;
              run(async () => { await api.del(`/api/admin/roles/${role.id}`); onChanged(); onClose(); });
            }}>Delete role</button>
          )}
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>Save</button>
        </div>
      </form>
    </Sheet>
  );
}

function roleSummary(role: Role, categories: { id: string; label: string }[]): string {
  if (role.perms.admin) return 'Full access and home management';
  const can = categories.filter((c) => role.perms.categories[c.id] === 'control').map((c) => c.label.toLowerCase());
  const rooms = role.perms.rooms === 'all' ? '' : ` · ${role.perms.rooms.length} room${role.perms.rooms.length === 1 ? '' : 's'}`;
  return (can.length ? `Controls ${can.slice(0, 3).join(', ')}${can.length > 3 ? ` +${can.length - 3} more` : ''}` : 'View only') + rooms;
}

export function FamilySettings() {
  const me = useStore((s) => s.me)!;
  const categories = useStore((s) => s.home!.categories);
  const [data, setData] = useState<FamilyData | null>(null);
  const [person, setPerson] = useState<FamilyUser | null>(null);
  const [role, setRole] = useState<Role | 'new' | null>(null);
  const [adding, setAdding] = useState(false);

  const load = () => api.get<FamilyData>('/api/admin/family').then(setData).catch(toastError);
  useEffect(() => { load(); }, []);

  if (!data) return <div className="page narrow"><PageHeader title="Family" back="/settings" /></div>;
  const roleName = (id: string) => data.roles.find((r) => r.id === id)?.name ?? '';

  return (
    <div className="page narrow">
      <PageHeader title="Family" back="/settings"
        actions={<button className="btn primary" onClick={() => setAdding(true)}><Plus size={18} /> Add</button>} />

      <h2 className="menu-title">People</h2>
      <ul className="menu">
        {data.users.map((u) => (
          <li key={u.id}>
            <button className="menu-link" onClick={() => setPerson(u)}>
              <Avatar name={u.name} color={u.disabled ? '#a39c90' : u.color} />
              <span className="grow">
                <strong>{u.name}{u.id === me.id && ' (you)'}</strong>
                <span className="muted">{roleName(u.roleId)} · @{u.username}{u.disabled && ' · paused'}</span>
              </span>
              <Pencil size={16} className="muted" />
            </button>
          </li>
        ))}
      </ul>

      {data.invites.length > 0 && (
        <>
          <h2 className="menu-title">Waiting to join</h2>
          <ul className="menu">
            {data.invites.map((inv) => (
              <li key={inv.token} className="menu-row">
                <span className="grow">
                  <strong>{inv.label || 'Invite'}</strong>
                  <span className="muted">{roleName(inv.roleId)} · expires {new Date(inv.expiresAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>
                </span>
                <button className="icon-btn" aria-label="Copy invite link" onClick={() => copy(inviteUrl(inv.token))}><Copy size={18} /></button>
                <button className="icon-btn" aria-label="Cancel invite" onClick={async () => {
                  await api.del(`/api/admin/invites/${inv.token}`).catch(toastError);
                  load();
                }}><Trash2 size={18} /></button>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="section-head"><h2 className="menu-title">Roles</h2><button className="link-btn" onClick={() => setRole('new')}>+ New role</button></div>
      <ul className="menu">
        {data.roles.map((r) => (
          <li key={r.id}>
            <button className="menu-link" onClick={() => setRole(r)}>
              <span className="grow"><strong>{r.name}</strong><span className="muted">{roleSummary(r, categories)}</span></span>
              <Pencil size={16} className="muted" />
            </button>
          </li>
        ))}
      </ul>

      {person && <PersonSheet user={person} roles={data.roles} isSelf={person.id === me.id} onClose={() => setPerson(null)} onChanged={load} />}
      {adding && <AddSheet roles={data.roles} onClose={() => setAdding(false)} onChanged={load} />}
      {role && <RoleSheet role={role === 'new' ? null : role} onClose={() => setRole(null)} onChanged={load} />}
    </div>
  );
}
