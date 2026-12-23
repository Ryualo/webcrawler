import React, { useEffect, useState } from 'react';
import { call, SpidarError } from '../core/rpc';
import { Icon, Mark, useApi } from '../ui/bits';

declare const chrome: any;
const tab = async (cmd: string, data?: any) => {
  const r = await chrome.runtime.sendMessage({ spidarTab: cmd, data });
  if (!r?.ok) throw new SpidarError(r?.error?.code || 'page', r?.error?.message || 'The page did not answer.');
  return r.result;
};

export function Popup() {
  const [page, setPage] = useState<{ title: string; follow: boolean; scrolling: boolean } | null>(null), [error, setError] = useState(''), { data: s } = useApi('settings.public', null, ['settings']), { data: g } = useApi('gaze.status', null, ['gaze']), { data: count } = useApi('memory.count', null, ['memory']);
  useEffect(() => { tab('state').then(setPage, (e) => setError(e.message)); }, []);
  const go = (cmd: string, data?: any) => () => tab(cmd, data).then(() => close(), (e) => setError(e.message));
  const app = (view: string) => () => call('app.open', { view }).then(() => close(), (e) => setError(e.message));
  return (
    <main className="popup s">
      <div className="row"><Mark size={26} /><b className="grow" style={{ fontSize: 15 }}>SPIDAR</b><button className="btn bare icon" aria-label="Settings" onClick={app('settings')}><Icon n="gear" /></button></div>
      {error ? <p className="note">{error}</p> : <p className="cut hint">{page?.title || ' '}</p>}
      <div className="stack tight"><button className="btn main" disabled={!page} onClick={go('read')}>Read this page</button><div className="row"><button className="btn grow" disabled={!page} onClick={go('visible')}>Visible part</button><button className="btn grow" disabled={!page} onClick={go('open', 'ask')}>Ask</button></div><div className="row"><button className="btn grow" disabled={!page} aria-pressed={page?.follow} onClick={go('follow')}>Follow along</button><button className="btn grow" disabled={!page} aria-pressed={page?.scrolling} onClick={go('scroll')}>Auto-scroll</button></div><div className="row"><button className="btn grow" disabled={!page} onClick={go('outline')}>Outline</button></div></div>
      <div className="row"><button className="btn bare small grow" onClick={app('memory')}>Memory{count ? ` (${count})` : ''}</button><button className="btn bare small grow" onClick={app('research')}>Research</button><button className="btn bare small grow" onClick={app('camera')}>Camera</button></div>
      {g?.phase === 'running' && <div className="note warn row"><span className="grow">Camera is on</span><button className="btn small" onClick={() => call('gaze.stop', null)}>Stop</button></div>}
      {s && <p className="faint">{s.aiConfigured ? s.modelLabel : 'No AI model set up. Add one in Settings for summaries and explanations in SPIDAR’s own words.'}</p>}
    </main>
  );
}
