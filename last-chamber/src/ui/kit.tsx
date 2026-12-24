import { type ButtonHTMLAttributes, type ReactNode, useEffect, useId, useRef } from 'react';
import { synth } from '../audio/synth';
import { audio } from '../audio/engine';
import { Icon } from './icons';

type Kind = 'main' | 'plain' | 'bare';
export function Button({ kind = 'plain', className = '', sound = 'click', onClick, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind; sound?: 'click' | 'select' | 'back' | null }) {
  return (
    <button
      type="button"
      className={`btn ${kind === 'main' ? 'btn-main' : kind === 'bare' ? 'btn-bare' : ''} ${className}`}
      onClick={(e) => {
        audio.unlock();
        if (sound) synth.ui(sound);
        onClick?.(e);
      }}
      {...p}
    />
  );
}

/** Native dialog: focus trap, Escape and inert background come from the browser. */
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (document.pointerLockElement) document.exitPointerLock();
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => (e.preventDefault(), onClose())}
      onClick={(e) => e.target === ref.current && onClose()}
      className={`rise plate fixed m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100vw-1.5rem)] ${wide ? 'max-w-2xl' : 'max-w-md'} overflow-hidden p-0 text-bone`}
    >
      <div className="flex max-h-[calc(100dvh-1.5rem)] flex-col">
        <header className="flex items-center justify-between gap-4 border-b border-rust py-2 pr-2 pl-5">
          <h2 id={id} className="font-title text-2xl">{title}</h2>
          <Button kind="bare" sound="back" className="btn-icon" aria-label="Close" onClick={onClose}><Icon name="close" /></Button>
        </header>
        <div className="overflow-y-auto overscroll-contain p-5">{children}</div>
      </div>
    </dialog>
  );
}

export function Slider({ label, value, onChange, min = 0, max = 1, step = 0.05, format = (v) => `${Math.round(v * 100)}%` }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; format?: (v: number) => string }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[minmax(7rem,1fr)_minmax(0,1.6fr)_3.2rem] items-center gap-3">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="range" className="slider" min={min} max={max} step={step} value={value} style={{ '--v': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} onChange={(e) => onChange(+e.target.value)} />
      <output htmlFor={id} className="num text-right text-ash">{format(value)}</output>
    </div>
  );
}

export function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`flex min-h-11 items-center justify-between gap-6 py-1.5 ${disabled ? 'text-ash' : 'cursor-pointer'}`}>
      <span>
        {label}
        {hint && <span className="block text-sm text-ash">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span aria-hidden className="relative h-7 w-13 flex-none rounded-[3px] border border-[#55594f] bg-ink transition-colors after:absolute after:top-[3px] after:left-[3px] after:h-5 after:w-5 after:rounded-[2px] after:bg-ash after:transition-transform peer-checked:border-bone peer-checked:after:translate-x-6 peer-checked:after:bg-bone peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-wax" />
    </label>
  );
}

export function Choice<T extends string>({ label, value, options, onChange, hideLabel }: { label: string; value: T; options: readonly { id: T; label: string; swatch?: string }[]; onChange: (v: T) => void; hideLabel?: boolean }) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className={hideLabel ? 'sr-only' : 'mb-1.5'}>{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <label key={o.id} className={`label relative flex min-h-11 cursor-pointer items-center justify-center rounded-[3px] border has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-wax ${o.swatch ? 'w-11' : 'grow px-3'} ${value === o.id ? 'border-bone bg-bone text-ink' : 'border-rust bg-pit text-bone'}`} style={o.swatch ? { background: o.swatch, boxShadow: value === o.id ? 'inset 0 0 0 3px #0d0f0d' : undefined } : undefined} title={o.swatch ? o.label : undefined}>
            <input type="radio" className="sr-only" name={name} checked={value === o.id} onChange={() => onChange(o.id)} aria-label={o.label} />
            {!o.swatch && o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
