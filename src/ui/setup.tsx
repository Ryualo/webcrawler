/** Getting a free model onto this computer. Used in the page panel and in Settings. */
import React from 'react';
import { DEVICE_MODELS, gb, type DeviceStatus } from '../device/models';
import { Icon } from './bits';

interface Actions {
  download: (id: string) => void;
  cancel: (id: string) => void;
  use?: (id: string) => void;
  remove?: (id: string) => void;
}

export function DeviceModels({ st, inUse, a, compact }: { st: DeviceStatus; inUse?: string; a: Actions; compact?: boolean }) {
  if (!st.supported) return <p className="hint">This browser cannot run models itself. Add a provider in Settings instead.</p>;
  return (
    <ul className="stack tight">
      {DEVICE_MODELS.map((m, i) => {
        const s = st.models.find((x) => x.id === m.id) || { id: m.id, phase: 'absent' as const, have: 0, error: undefined }, pct = Math.min(100, (s.have / m.bytes) * 100);
        const busy = s.phase === 'downloading' || s.phase === 'checking';
        return (
          <li key={m.id} className="box stack tight" style={{ padding: 12 }}>
            <div className="row"><b className="grow" style={{ fontWeight: 600 }}>{m.name}</b><span className="hint num">{s.phase === 'ready' ? (inUse === m.id ? 'In use' : 'Ready') : gb(m.bytes)}</span></div>
            {!busy && s.phase !== 'ready' && <p className="hint">{m.hint}</p>}
            {busy && <><div className="bar" role="progressbar" aria-valuenow={Math.round(pct)} aria-label={`Downloading ${m.name}`}><i style={{ width: `${pct}%` }} /></div><p className="hint num">{s.phase === 'checking' ? 'Checking the file' : `${gb(s.have)} of ${gb(m.bytes)}`}</p></>}
            {s.error && <p className="note bad" role="alert">{s.error}</p>}
            <div className="row wrap">
              {busy ? <button type="button" className="btn small" onClick={() => a.cancel(m.id)}>Pause</button>
                : s.phase !== 'ready' ? <button type="button" className={`btn small ${i ? '' : 'main'}`} onClick={() => a.download(m.id)}><Icon n="down" />{s.phase === 'partial' ? `Continue (${Math.round(pct)}% done)` : 'Download'}</button>
                : a.use && inUse !== m.id && <button type="button" className="btn small" onClick={() => a.use!(m.id)}>Use this one</button>}
              {!compact && a.remove && s.phase !== 'absent' && !busy && <button type="button" className="btn small bare danger" onClick={() => a.remove!(m.id)}>Delete file</button>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
