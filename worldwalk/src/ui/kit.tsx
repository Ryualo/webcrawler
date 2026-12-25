import { ChevronDown, X, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { Basis } from '@/core/types';
import type { InteriorClass } from '@/interior/types';
import { useLayout } from './layout';

export function Button({ icon: Icon, tone = 'plain', children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: LucideIcon; tone?: 'primary' | 'plain' | 'quiet' | 'danger' }) {
  return (
    <button type="button" className={`btn btn-${tone} ${className}`} {...rest}>
      {Icon && <Icon size={16} strokeWidth={1.75} aria-hidden />}
      {children && <span>{children}</span>}
    </button>
  );
}

export function IconButton({ icon: Icon, label, active, className = '', ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & { icon: LucideIcon; label: string; active?: boolean }) {
  return (
    <button type="button" className={`icon-btn ${className}`} aria-label={label} title={label} aria-pressed={active} {...rest}>
      <Icon size={18} strokeWidth={1.75} aria-hidden />
    </button>
  );
}

export function Segmented<T extends string | number>({ label, value, options, onChange, hideLabel }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; hideLabel?: boolean }) {
  const name = useId();
  return (
    <fieldset className="field segmented">
      <legend className={hideLabel ? 'sr-only' : ''}>{label}</legend>
      <div className="segments">
        {options.map((o) => (
          <label key={o.value} className={o.value === value ? 'on' : ''}>
            <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`toggle ${disabled ? 'disabled' : ''}`}>
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export function Slider({ label, value, min, max, step, format, onCommit }: { label: string; value: number; min: number; max: number; step: number; format: (v: number) => string; onCommit: (v: number) => void }) {
  const [live, setLive] = useState(value);
  useEffect(() => setLive(value), [value]);
  const commit = () => live !== value && onCommit(live);
  return (
    <label className="field slider">
      <span>
        {label} <output>{format(live)}</output>
      </span>
      <input type="range" min={min} max={max} step={step} value={live} onChange={(e) => setLive(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
    </label>
  );
}

/** A number the user types; it applies on Enter or when the field is left. */
export function NumberField({ label, value, min, max, step = 0.1, unit, digits = 1, onCommit }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; digits?: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(value.toFixed(digits));
  useEffect(() => setText(value.toFixed(digits)), [value, digits]);
  const commit = () => {
    const v = Number(text.replace(',', '.'));
    if (!text.trim() || !Number.isFinite(v)) return setText(value.toFixed(digits));
    const c = Math.max(min, Math.min(max, v));
    setText(c.toFixed(digits));
    if (Math.abs(c - value) > 10 ** -digits / 2) onCommit(c);
  };
  return (
    <label className="field number">
      <span>{label}</span>
      <span className="with-unit">
        <input type="number" inputMode="decimal" value={text} min={min} max={max} step={step} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />
        {unit && <span>{unit}</span>}
      </span>
    </label>
  );
}

export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <label className="field select">
      <span>{label}</span>
      <span className="select-box">
        <select value={value} onChange={(e) => onChange(e.target.value as T)}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown size={14} aria-hidden />
      </span>
    </label>
  );
}

export function TextField({ label, value, onChange, placeholder, multiline }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean }) {
  return (
    <label className="field text">
      <span>{label}</span>
      {multiline ? <textarea rows={2} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} /> : <input type="text" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />}
    </label>
  );
}

export function Section({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details className="section" open={open}>
      <summary>
        {title}
        <ChevronDown size={15} aria-hidden />
      </summary>
      <div className="section-body">{children}</div>
    </details>
  );
}

const BASIS: Record<Basis, string> = { documented: 'Recorded', derived: 'Derived', assumed: 'Assumed', edited: 'Your value' };
/** Every value from outside carries one of these: line style and word, never colour alone. */
export function BasisMark({ basis, source }: { basis: Basis; source: string }) {
  return (
    <span className={`basis basis-${basis}`} title={source}>
      <svg width="18" height="6" aria-hidden>
        <line x1="1" y1="3" x2="17" y2="3" />
      </svg>
      {BASIS[basis]}
    </span>
  );
}

export const CLASS_TEXT: Record<InteriorClass, { label: string; detail: string }> = {
  simulated: { label: 'Simulated interior', detail: 'Invented by a generator. It does not show the real rooms.' },
  contributed: { label: 'User-contributed interior', detail: 'Made or mapped by people. Not independently checked.' },
  verified: { label: 'Verified interior', detail: 'Compared with the real building by a reviewer.' },
};
export function ClassBadge({ of, long }: { of: InteriorClass; long?: boolean }) {
  const t = CLASS_TEXT[of];
  return (
    <span className={`class-badge class-${of}`} title={t.detail}>
      <svg width="18" height="6" aria-hidden>
        <line x1="1" y1="3" x2="17" y2="3" />
      </svg>
      <span>
        {t.label}
        {long && <small>{t.detail}</small>}
      </span>
    </span>
  );
}

/** A card at the side, or a sheet from the bottom edge on phones and upright tablets. */
export function Panel({ title, side, onClose, children, actions, tall }: { title: ReactNode; side: 'left' | 'right'; onClose: () => void; children: ReactNode; actions?: ReactNode; tall?: boolean }) {
  const { panels } = useLayout();
  const [full, setFull] = useState(!!tall);
  const from = useRef<number | null>(null);
  const id = useId();
  const sheet = panels === 'sheet';
  return (
    <section className={`panel panel-${sheet ? 'sheet' : side} ${sheet && full ? 'full' : ''}`} aria-labelledby={id} data-testid={`panel-${side}`}>
      <header
        onPointerDown={(e) => {
          if (sheet && !(e.target as HTMLElement).closest('button')) from.current = e.clientY;
        }}
        onPointerUp={(e) => {
          if (from.current === null) return;
          const d = e.clientY - from.current;
          from.current = null;
          if (d < -24) setFull(true);
          else if (d > 24) (full ? () => setFull(false) : onClose)();
          else setFull((f) => !f);
        }}
      >
        {sheet && <span className="grabber" aria-hidden />}
        <h2 id={id}>{title}</h2>
        <IconButton icon={X} label="Close" onClick={onClose} />
      </header>
      <div className="panel-body">{children}</div>
      {actions && <footer>{actions}</footer>}
    </section>
  );
}

export function Dialog({ title, onClose, children, actions }: { title: string; onClose: () => void; children: ReactNode; actions: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={ref} className="dialog" onCancel={(e) => (e.preventDefault(), onClose())} aria-label={title}>
      <h2>{title}</h2>
      <div className="dialog-body">{children}</div>
      <div className="dialog-actions">{actions}</div>
    </dialog>
  );
}
