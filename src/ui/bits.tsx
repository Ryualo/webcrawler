import React, { useCallback, useEffect, useState } from 'react';
import { call, onEvent } from '../core/rpc';
import type { Api } from '../core/api';

const PATHS: Record<string, string> = {
  read: 'M4 5h7v15H4zM13 5h7v15h-7z', eye: 'M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z', chat: 'M4 5h16v11H9l-5 4z',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l5 5', brain: 'M6 7a2 2 0 100-4 2 2 0 000 4zM18 9a2 2 0 100-4 2 2 0 000 4zM12 21a2 2 0 100-4 2 2 0 000 4zM7.5 6.5l3.5 10.6M16.8 8.7l-3.8 8.6M8 5.3l8 1.4',
  gear: 'M12 9a3 3 0 100 6 3 3 0 000-6zM12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.8 2.8M16.2 16.2L19 19M19 5l-2.8 2.8M7.8 16.2L5 19', cam: 'M3 7h11v10H3zM14 11l7-4v10l-7-4',
  minus: 'M6 12h12', scroll: 'M6 5l6 6 6-6M6 13l6 6 6-6', plus: 'M12 6v12M6 12h12', outline: 'M4 6h16M8 12h12M8 18h12M4 12h.01M4 18h.01', x: 'M6 6l12 12M18 6L6 18', pause: 'M8 5v14M16 5v14', play: 'M7 5l12 7-12 7z', save: 'M6 3h12v18l-6-5-6 5z',
  spot: 'M10 4a6 6 0 100 12 6 6 0 000-12zM14.5 14.5L20 20M10 7.5v3M10 12.8v.01', chart: 'M4 20V10M10 20V4M16 20v-7M21 20H3', library: 'M5 4v16M9 4v16M13 5l5 15M3 20h18', walk: 'M12 4v16M6 14l6 6 6-6', spark: 'M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z', send: 'M4 12l16-8-6 16-3-6z', stop: 'M7 7h10v10H7z', down: 'M12 4v12M7 11l5 5 5-5M4 20h16'
};
export const Icon = ({ n }: { n: string }) => <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[n]} /></svg>;

export const Mark = ({ size = 24 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 48 48" fill="none" stroke="#6cc7f0" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 26L11 32 7 43M20 24L8 25 2 32M20 21L8 17 2 9M22 18L14 10 13 2M27 26L37 32 41 43M28 24L40 25 46 32M28 21L40 17 46 9M26 18L34 10 35 2" />
    <path d="M24 5l5 5-1 9h-8l-1-9zM20.5 19h7l1.5 6-5 5-5-5z" fill="#0d0f12" stroke="#d6f0ff" />
  </svg>
);

export const Dots = ({ label }: { label: string }) => <p className="row hint" role="status"><span className="dots"><span /><span /><span /></span>{label}</p>;

const inline = (s: string) =>
  s.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((p, i) => (p.startsWith('`') && p.length > 2 ? <code key={i}>{p.slice(1, -1)}</code> : p.startsWith('**') && p.length > 4 ? <b key={i}>{p.slice(2, -2)}</b> : p));

/** Just enough Markdown for answers. Builds elements, never HTML strings. */
export function Prose({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  text.split(/(```[\s\S]*?(?:```|$))/).forEach((part, i) => {
    if (part.startsWith('```')) return void out.push(<pre key={i}><code>{part.replace(/^```\w*\n?/, '').replace(/```$/, '')}</code></pre>);
    part.split(/\n{2,}/).forEach((para, j) => {
      const lines = para.split('\n').filter((l) => l.trim()), key = `${i}-${j}`;
      if (!lines.length) return;
      const ul = /^\s*[-*•]\s+/, ol = /^\s*\d+[.)]\s+/;
      const rest = lines.findIndex((l) => ul.test(l) || ol.test(l));
      if (rest > 0) out.push(<p key={key + 'p'}>{inline(lines.slice(0, rest).join(' '))}</p>);
      if (rest >= 0) {
        const re = ul.test(lines[rest]) ? ul : ol, T = re === ul ? 'ul' : 'ol';
        out.push(<T key={key}>{lines.slice(rest).map((l, k) => <li key={k}>{inline(l.replace(re, ''))}</li>)}</T>);
      } else if (/^#{1,6}\s/.test(lines[0])) {
        out.push(<h3 key={key}>{inline(lines[0].replace(/^#+\s/, ''))}</h3>);
        if (lines.length > 1) out.push(<p key={key + 'r'}>{inline(lines.slice(1).join(' '))}</p>);
      } else out.push(<p key={key}>{inline(lines.join(' '))}</p>);
    });
  });
  return <div className="prose">{out}</div>;
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(([v, l]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>)}</div>;
}

export const Switch = ({ on, set, label, hint }: { on: boolean; set: (v: boolean) => void; label: string; hint?: string }) => (
  <label className="switch"><input type="checkbox" role="switch" checked={on} onChange={(e) => set(e.target.checked)} /><span><span style={{ fontWeight: 500 }}>{label}</span>{hint && <span className="hint" style={{ display: 'block' }}>{hint}</span>}</span></label>
);

export { uid } from '../core/util';
export const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : m < 43_200 ? `${Math.round(m / 1440)} d ago` : new Date(t).toLocaleDateString();
};
export const dur = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
export const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

/** Live query: reloads when the engine reports a change. */
export function useApi<K extends keyof Api>(method: K, params: Parameters<Api[K]>[0], events: string[] = []) {
  const [data, setData] = useState<ReturnType<Api[K]> | null>(null), [error, setError] = useState<string | null>(null);
  const key = JSON.stringify(params);
  const reload = useCallback(() => call(method, JSON.parse(key)).then((d) => (setData(d), setError(null)), (e) => setError(e.message)), [method, key]);
  useEffect(() => {
    void reload();
    let t = 0;
    const off = onEvent((e) => {
      if (!events.includes(e)) return;
      clearTimeout(t);
      t = window.setTimeout(reload, 120);
    });
    return () => (clearTimeout(t), off());
  }, [reload]);
  return { data, error, reload };
}

/** Runs an action, keeping its progress and failure visible. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
  const run = async <T,>(name: string, f: () => Promise<T>): Promise<T | undefined> => {
    setBusy(name);
    setError(null);
    try {
      return await f();
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, run, setError };
}

export function download(name: string, text: string, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
