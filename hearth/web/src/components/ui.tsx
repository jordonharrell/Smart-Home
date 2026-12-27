// Small shared building blocks: sheets, confirm dialogs, toasts, form controls.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Check, ChevronLeft, X } from 'lucide-react';
import { ICONS, Icon } from '../icons';
import { useStore } from '../store';
import { linkProps } from '../router';

// --- sheet (bottom sheet on phones, dialog on larger screens) ---------------
let openSheets = 0;

export function Sheet({ title, onClose, children, wide = false, headerExtra }: {
  title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean; headerExtra?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Only the top-most sheet reacts to Escape.
      const sheets = document.querySelectorAll('.sheet');
      if (e.key === 'Escape' && sheets[sheets.length - 1] === ref.current && !document.querySelector('.confirm')) close.current();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    openSheets += 1;
    document.body.classList.add('no-scroll');
    return () => {
      document.removeEventListener('keydown', onKey);
      openSheets -= 1;
      if (openSheets === 0) document.body.classList.remove('no-scroll');
      previous?.focus?.();
    };
  }, []);

  return (
    <div className="sheet-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`sheet${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} tabIndex={-1} ref={ref}>
        <header className="sheet-head">
          <h2>{title}</h2>
          {headerExtra}
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={20} /></button>
        </header>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

// --- confirm ------------------------------------------------------------------
interface ConfirmRequest { message: string; confirmLabel: string; danger: boolean; resolve: (ok: boolean) => void }
let current: ConfirmRequest | null = null;
const confirmListeners = new Set<() => void>();
const emitConfirm = () => confirmListeners.forEach((fn) => fn());

export function confirm(message: string, { confirmLabel = 'Confirm', danger = false } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    current?.resolve(false);
    current = { message, confirmLabel, danger, resolve };
    emitConfirm();
  });
}

export function ConfirmHost() {
  const request = useSyncExternalStore(
    (fn) => { confirmListeners.add(fn); return () => confirmListeners.delete(fn); },
    () => current,
  );
  if (!request) return null;
  const answer = (ok: boolean) => { request.resolve(ok); current = null; emitConfirm(); };
  return (
    <div className="sheet-backdrop confirm-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) answer(false); }}>
      <div className="confirm" role="alertdialog" aria-modal="true">
        <p>{request.message}</p>
        <div className="row end">
          <button className="btn" onClick={() => answer(false)}>Cancel</button>
          <button className={`btn ${request.danger ? 'danger' : 'primary'}`} autoFocus onClick={() => answer(true)}>
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// --- toasts -------------------------------------------------------------------
export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}
    </div>
  );
}

// --- controls -----------------------------------------------------------------
export function Switch({ checked, onChange, disabled, label }: {
  checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; label: string;
}) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      className={`switch${checked ? ' on' : ''}`} onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, disabled, label }: {
  value: T; options: { value: T; label: ReactNode }[]; onChange: (next: T) => void; disabled?: boolean; label: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value} type="button" role="radio" aria-checked={o.value === value} disabled={disabled}
          className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A range slider that updates instantly on screen but only sends the value once the drag settles. */
export function Slider({ value, min = 0, max = 100, step = 1, onCommit, disabled, label, format, className }: {
  value: number; min?: number; max?: number; step?: number; onCommit: (value: number) => void;
  disabled?: boolean; label: string; format?: (value: number) => string; className?: string;
}) {
  const [local, setLocal] = useState(value);
  const dragging = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => { if (!dragging.current) setLocal(value); }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const change = (next: number) => {
    setLocal(next);
    dragging.current = true;
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      onCommit(next);
      // Hold the local value briefly so a late server echo does not make the thumb jump back.
      timer.current = window.setTimeout(() => { dragging.current = false; }, 1500);
    }, 250);
  };
  const pct = ((local - min) / (max - min)) * 100;
  return (
    <div className={`slider ${className ?? ''}`}>
      <div className="slider-top"><span>{label}</span><span className="num">{format ? format(local) : local}</span></div>
      <input
        type="range" min={min} max={max} step={step} value={local} disabled={disabled} aria-label={label}
        style={{ '--fill': `${pct}%` } as React.CSSProperties}
        onChange={(e) => change(Number(e.target.value))}
      />
    </div>
  );
}

export function IconPicker({ value, choices, onChange }: { value: string | null; choices: string[]; onChange: (name: string) => void }) {
  return (
    <div className="icon-picker" role="radiogroup" aria-label="Icon">
      {choices.filter((name) => ICONS[name]).map((name) => (
        <button
          key={name} type="button" role="radio" aria-checked={value === name} aria-label={name.replaceAll('-', ' ')}
          className={value === name ? 'on' : ''} onClick={() => onChange(name)}
        >
          <Icon name={name} size={20} />
        </button>
      ))}
    </div>
  );
}

export function ColorPicker({ value, colors, onChange, allowCustom = false }: {
  value: string; colors: string[]; onChange: (hex: string) => void; allowCustom?: boolean;
}) {
  const isCustom = !colors.includes(value);
  return (
    <div className="color-picker" role="radiogroup" aria-label="Color">
      {colors.map((hex) => (
        <button
          key={hex} type="button" role="radio" aria-checked={value === hex} aria-label={`Color ${hex}`}
          style={{ background: hex }} onClick={() => onChange(hex)}
        >
          {value === hex && <Check size={16} />}
        </button>
      ))}
      {allowCustom && (
        <label className={`custom-color${isCustom ? ' on' : ''}`} style={isCustom ? { background: value } : undefined}>
          <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Custom color" />
          {isCustom ? <Check size={16} /> : '+'}
        </label>
      )}
    </div>
  );
}

export function Avatar({ name, color, size = 36 }: { name: string; color: string; size?: number }) {
  return (
    <span className="avatar" style={{ background: color, width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}

export function PageHeader({ title, subtitle, back, actions }: {
  title: ReactNode; subtitle?: ReactNode; back?: string; actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      {back && <a className="icon-btn back" aria-label="Back" {...linkProps(back)}><ChevronLeft size={22} /></a>}
      <div className="page-title">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} size={28} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

/** Wraps an async action with a busy flag and error message. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await fn(); return true; } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      return false;
    } finally { setBusy(false); }
  };
  return { busy, error, run, setError };
}
