import { ReactNode, useId } from 'react';
import { game } from './game';

const tick = () => game().audio.ui();

export function Item(p: { children: ReactNode; onClick: () => void; disabled?: boolean; note?: string; autoFocus?: boolean }) {
  return (
    <button type="button" className="item" disabled={p.disabled} autoFocus={p.autoFocus} onMouseEnter={tick} onClick={p.onClick}>
      <span>{p.children}</span>
      {p.note && <small>{p.note}</small>}
    </button>
  );
}
export function Slider(p: { label: string; value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="row">
      <label htmlFor={id}>{p.label}</label>
      <input id={id} type="range" min={p.min} max={p.max} step={p.step} value={p.value} style={{ ['--k' as string]: `${((p.value - p.min) / (p.max - p.min)) * 100}%` }} onChange={(e) => p.onChange(Number(e.target.value))} />
      <output htmlFor={id}>{p.format(p.value)}</output>
    </div>
  );
}
export function Choice<T extends string>(p: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <div className="row choice" role="radiogroup" aria-labelledby={id}>
      <span id={id} className="label">{p.label}</span>
      <div className="options">
        {p.options.map(([v, l]) => (
          <button type="button" key={v} role="radio" aria-checked={v === p.value} onClick={() => { tick(); p.onChange(v); }}>{l}</button>
        ))}
      </div>
    </div>
  );
}
export function Toggle(p: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return <Choice label={p.label} value={p.value ? 'on' : 'off'} options={[['on', 'On'], ['off', 'Off']]} onChange={(v) => p.onChange(v === 'on')} />;
}
export function Panel(p: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <section className="panel" aria-label={p.title}>
      <header><h2>{p.title}</h2><button type="button" className="back" autoFocus onClick={p.onClose}>Back</button></header>
      <div className="body">{p.children}</div>
    </section>
  );
}
