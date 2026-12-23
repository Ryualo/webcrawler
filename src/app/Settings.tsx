import React, { useEffect, useRef, useState } from 'react';
import { call, inExtension, onEvent } from '../core/rpc';
import { BUILT_IN, DEVICE_PROVIDER, modelName, type DeviceStatus } from '../device/models';
import { DeviceModels } from '../ui/setup';
import { PROVIDER_PRESETS, TASK_KINDS, type ModelInfo, type ModelRef, type ProviderConfig, type Settings as S, type TaskKind } from '../core/settings';
import { IntroButton } from './Intro';
import { Seg, Switch, useAction, useApi } from '../ui/bits';

type Edit = (f: (s: S) => void) => void;

export function Settings() {
  const [s, setS] = useState<S | null>(null), [keyed, setKeyed] = useState<string[]>([]), [error, setError] = useState(''), [saved, setSaved] = useState(false), t = useRef(0), pending = useRef<S | null>(null);
  useEffect(() => { call('settings.get', null).then((r) => (setS(r.settings), setKeyed(r.keyed)), (e) => setError(e.message)); 
    // A finished model download changes the settings from outside; don't overwrite that with an old copy.
    const off = onEvent((e) => { if (e === 'settings' && !pending.current) void call('settings.get', null).then((r) => { if (!pending.current) setS(r.settings); }, () => undefined); });
    return () => { off(); void flush(); }; }, []);
  const flush = async () => {
    clearTimeout(t.current);
    const next = pending.current;
    pending.current = null;
    if (!next) return;
    try { setKeyed((await call('settings.save', { settings: next })).keyed); setError(''); setSaved(true); setTimeout(() => setSaved(false), 1500); } catch (e: any) { setError(`Not saved: ${e.message}`); }
  };
  const edit: Edit = (f) => setS((cur) => {
    const next = structuredClone(cur!);
    f(next);
    pending.current = next;
    clearTimeout(t.current);
    t.current = window.setTimeout(flush, 400);
    return next;
  });
  if (!s) return <div className="page text"><h1>Settings</h1>{error && <p className="note bad">{error}</p>}</div>;
  const n = (v: string, d: number) => (v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
  return (
    <div className="page text" style={{ gap: 34 }}>
      <div className="row"><h1 className="grow">Settings</h1><span className="hint" role="status">{saved ? 'Saved' : ''}</span></div>
      {error && <p className="note bad" role="alert">{error}</p>}
      {inExtension() && <Device s={s} />}
      <section className="stack" id="models"><div><h2>AI providers</h2><p className="sub">Requests go straight from this browser to the provider you choose. For long research reports and outlines you need one of these; the free models above are too small.</p></div>
        {s.providers.filter((p) => p.kind !== 'device').map((p) => <Provider key={p.id} p={p} keyed={keyed.includes(p.id)} edit={edit} flush={flush} onKeyed={setKeyed} />)}
        <Add s={s} edit={edit} /></section>
      <section className="stack"><div><h2>Which model does what</h2><p className="sub">Models are tried from top to bottom. An empty task borrows a related one.</p></div><Routes s={s} edit={edit} /></section>
      <section className="stack"><h2>Answers</h2>
        <div className="half">
          <label><span className="label">Longest answer, in tokens</span><input className="field num" type="number" min={256} step={256} value={s.ai.maxOutputTokens} onChange={(e) => edit((x) => (x.ai.maxOutputTokens = n(e.target.value, 4096)))} /></label>
          <label><span className="label">Temperature</span><input className="field num" type="number" min={0} max={2} step={0.1} placeholder="Model default" value={s.ai.temperature ?? ''} onChange={(e) => edit((x) => (x.ai.temperature = e.target.value === '' ? null : n(e.target.value, 0.4)))} /></label>
          <label><span className="label">Reasoning effort</span><select className="field" value={s.ai.effort || ''} onChange={(e) => edit((x) => (x.ai.effort = (e.target.value || null) as any))}><option value="">Model default</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
          <label><span className="label">Give up after, in seconds</span><input className="field num" type="number" min={5} max={600} value={s.ai.timeoutMs / 1000} onChange={(e) => edit((x) => (x.ai.timeoutMs = n(e.target.value, 90) * 1000))} /></label>
          <label><span className="label">Retries</span><input className="field num" type="number" min={0} max={5} value={s.ai.maxRetries} onChange={(e) => edit((x) => (x.ai.maxRetries = n(e.target.value, 2)))} /></label>
          <label><span className="label">Daily token limit</span><input className="field num" type="number" min={0} step={10000} value={s.ai.dailyTokenLimit} onChange={(e) => edit((x) => (x.ai.dailyTokenLimit = n(e.target.value, 0)))} /><span className="hint">0 means no limit</span></label>
        </div>
        <Switch on={s.ai.streaming} set={(v) => edit((x) => (x.ai.streaming = v))} label="Show answers as they are written" /></section>
      <section className="stack"><h2>Spider</h2>
        <Switch on={s.spider.enabled} set={(v) => edit((x) => (x.spider.enabled = v))} label="Show the spider on pages" hint="When off, SPIDAR still opens from the toolbar." />
        <label><span className="label">Speed <span className="hint num">{s.spider.speed}×</span></span><input type="range" min={0.5} max={3} step={0.25} value={s.spider.speed} onChange={(e) => edit((x) => (x.spider.speed = Number(e.target.value)))} style={{ width: '100%', accentColor: 'var(--accent)' }} /></label>
        <div><span className="label">Movement</span><Seg label="Movement" value={s.spider.motion} onChange={(v) => edit((x) => (x.spider.motion = v))} options={[['system', 'Follow system'], ['full', 'Full'], ['reduced', 'Reduced']]} /></div>
        <div><span className="label">Performance</span><Seg label="Performance" value={s.performance} onChange={(v) => edit((x) => (x.performance = v))} options={[['auto', 'Automatic'], ['low', 'Save power'], ['balanced', 'Balanced'], ['high', 'Full detail']]} /></div>
        <label><span className="label">Falls asleep after, in seconds</span><input className="field num" style={{ maxWidth: 160 }} type="number" min={15} value={s.spider.sleepAfterMs / 1000} onChange={(e) => edit((x) => (x.spider.sleepAfterMs = n(e.target.value, 90) * 1000))} /></label>
        <label><span className="label">Never appear on these sites</span><textarea className="field" rows={2} placeholder="mail.example.com" defaultValue={s.pausedSites.join('\n')} onBlur={(e) => { const v = e.target.value.split(/[\s,]+/).filter(Boolean); edit((x) => (x.pausedSites = v)); }} /></label></section>
      <section className="stack"><h2>Suggestions and memory</h2>
        <Switch on={s.proactive.enabled} set={(v) => edit((x) => (x.proactive.enabled = v))} label="Point things out" hint="When you use SPIDAR on a page, it looks for unfamiliar terms, conflicts and links to your memory. Before that, it only compares with memory on this device." />
        {s.proactive.enabled && <label><span className="label">At most, per page</span><input className="field num" style={{ maxWidth: 160 }} type="number" min={1} max={10} value={s.proactive.maxPerPage} onChange={(e) => edit((x) => (x.proactive.maxPerPage = n(e.target.value, 3)))} /></label>}
        <Switch on={s.memory.saveOnRead} set={(v) => edit((x) => (x.memory.saveOnRead = v))} label="Remember what I read and explain" hint="Saves key passages with their source. Off keeps only what you save yourself." /></section>
      <section className="stack"><div><h2>Auto-scroll</h2><p className="sub">Moves the page with your eyes, using the camera. Start it from the spider’s menu or with Alt+A; Esc stops it. Without the camera it can go at a steady reading pace instead.</p></div>
        <label><span className="label">Words a minute, without the camera</span><input className="field num" style={{ maxWidth: 160 }} type="number" min={60} max={800} step={20} value={s.gaze.paceWpm} onChange={(e) => edit((x) => (x.gaze.paceWpm = n(e.target.value, 220)))} /></label></section>
      <section className="stack"><div><h2>Attention</h2><p className="sub">Used only while Camera Mode runs. <a href="#camera">Set up Camera Mode</a></p></div>
        <Switch on={s.gaze.showCursor} set={(v) => edit((x) => (x.gaze.showCursor = v))} label="Show the estimated gaze" hint="The ring is as wide as the measured error, so it gets smaller as training and clicks teach it." />
        <Switch on={s.gaze.showWord} set={(v) => edit((x) => (x.gaze.showWord = v))} label="Mark the words I am reading" hint="Appears once SPIDAR is fairly sure of them. Combines your eyes with where the words are and how reading moves." />
        <div className="half">
          <label><span className="label">Resume after, in seconds</span><input className="field num" type="number" min={0.5} max={15} step={0.5} value={s.gaze.resumeDelayMs / 1000} onChange={(e) => edit((x) => (x.gaze.resumeDelayMs = n(e.target.value, 2.5) * 1000))} /></label>
          <label><span className="label">Dwell that counts, in ms</span><input className="field num" type="number" min={100} max={3000} step={50} value={s.gaze.dwellMs} onChange={(e) => edit((x) => (x.gaze.dwellMs = n(e.target.value, 350)))} /></label>
          <label><span className="label">Lowest confidence used, %</span><input className="field num" type="number" min={10} max={95} step={5} value={Math.round(s.gaze.minConfidence * 100)} onChange={(e) => edit((x) => (x.gaze.minConfidence = n(e.target.value, 45) / 100))} /></label>
        </div></section>
      <section className="stack"><div><h2>Introduction</h2><p className="sub">The film from your first visit, a minute and a half on what SPIDAR does.</p></div><div><IntroButton /></div></section>
      <Usage />
    </div>
  );
}

/** Free models that run on this computer. */
function Device({ s }: { s: S }) {
  const [st, setSt] = useState<DeviceStatus | null>(null), act = useAction(), [pct, setPct] = useState<number | null>(null);
  useEffect(() => {
    void call('device.status', null).then(setSt, () => undefined);
    return onEvent((e, d) => e === 'device' && setSt((x) => x && { ...x, models: x.models.map((m) => (m.id === d.id ? d : m)) }));
  }, []);
  const inUse = s.routes.chat.find((r) => r.providerId === DEVICE_PROVIDER)?.model, first = s.routes.chat[0]?.providerId === DEVICE_PROVIDER;
  // Chrome only fetches its model right after a click on a visible page, so this cannot run in the background.
  const fetchBuiltIn = () => act.run('built', async () => {
    const session = await (globalThis as any).LanguageModel.create({ monitor: (m: any) => m.addEventListener('downloadprogress', (e: any) => setPct(Math.round(e.loaded * 100))) });
    session.destroy();
    setPct(null);
    setSt(await call('device.use', { id: BUILT_IN }));
  });
  return (
    <section className="stack" id="device"><div><h2>Free AI on this computer</h2><p className="sub">An open model that answers questions and explains passages without an account, a key or sending anything out. {inUse ? (first ? `In use: ${modelName(inUse)}.` : `${modelName(inUse)} stands in when your provider fails.`) : ''}</p></div>
      {st ? <DeviceModels st={st} inUse={inUse} a={{ download: (id) => act.run(id, async () => setSt(await call('device.download', { id }))), cancel: (id) => act.run(id, async () => setSt(await call('device.cancel', { id }))), use: (id) => act.run(id, async () => setSt(await call('device.use', { id }))), remove: (id) => confirm(`Delete ${modelName(id)} from this computer?`) && act.run(id, async () => setSt(await call('device.remove', { id }))) }} /> : <p className="hint">Checking this computer</p>}
      {st && st.builtIn !== 'none' && <div className="box row"><div className="grow"><b style={{ fontWeight: 600 }}>Chrome built-in AI</b><p className="hint">{st.builtIn === 'ready' ? 'Already on this computer.' : pct === null ? 'Chrome can download its own model, several GB in size.' : `Chrome is downloading it: ${pct}%`}</p></div>{inUse !== BUILT_IN && <button className="btn small" disabled={!!act.busy} onClick={() => (st.builtIn === 'ready' ? act.run('use', async () => setSt(await call('device.use', { id: BUILT_IN }))) : fetchBuiltIn())}>{st.builtIn === 'ready' ? 'Use this one' : 'Let Chrome download it'}</button>}{inUse === BUILT_IN && <span className="hint">In use</span>}</div>}
      {act.error && <p className="note bad" role="alert">{act.error}</p>}
      <p className="hint">Small models make mistakes. SPIDAR gives them the passages that matter, shows which ones they used, and flags figures it cannot find there.</p>
    </section>
  );
}

function Provider({ p, keyed, edit, flush, onKeyed }: { p: ProviderConfig; keyed: boolean; edit: Edit; flush: () => Promise<void>; onKeyed: (k: string[]) => void }) {
  const act = useAction(), [key, setKey] = useState(''), [ok, setOk] = useState(''), [found, setFound] = useState<ModelInfo[] | null>(null), [q, setQ] = useState(''), [open, setOpen] = useState(!p.models.length);
  const me = (f: (x: ProviderConfig) => void) => edit((s) => f(s.providers.find((x) => x.id === p.id)!));
  const saveKey = () => act.run('key', async () => { await flush(); onKeyed((await call('settings.setKey', { providerId: p.id, key })).keyed); setKey(''); setOk('Key saved.'); });
  const list = () => act.run('list', async () => { await flush(); if (key) await saveKey(); setFound(await call('models.list', { providerId: p.id })); });
  const test = (m: string) => act.run(`t:${m}`, async () => { await flush(); const r = await call('models.test', { providerId: p.id, model: m }); setOk(`${m} answered in ${(r.latencyMs / 1000).toFixed(1)} s.`); });
  const toggle = (m: ModelInfo) => me((x) => { const i = x.models.findIndex((y) => y.id === m.id); if (i >= 0) x.models.splice(i, 1); else x.models.push(m); });
  const shown = found?.filter((m) => `${m.id} ${m.name || ''}`.toLowerCase().includes(q.toLowerCase())).slice(0, 60);
  return (
    <div className="box stack">
      <div className="row"><h3 className="grow">{p.label}</h3><span className="hint">{keyed ? 'Key stored' : p.keyOptional ? 'No key needed' : 'Key missing'}</span><button className="btn small bare" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Edit'}</button></div>
      {!open && <p className="hint">{p.models.map((m) => m.id).join(', ') || 'No models chosen'}</p>}
      {open && <>
        {p.id === 'qwen-free' && <p className="note warn">This is a third-party service that needs no account. Page text you ask about is sent to it.</p>}
        <label><span className="label">Address</span><input className="field" value={p.baseUrl} placeholder="https://host/v1" onChange={(e) => me((x) => (x.baseUrl = e.target.value))} /></label>
        <div><label className="label" htmlFor={`k-${p.id}`}>API key{p.keyOptional ? ' (optional)' : ''}</label><div className="row"><input id={`k-${p.id}`} className="field grow" type="password" autoComplete="off" placeholder={keyed ? 'Stored. Type to replace it' : ''} value={key} onChange={(e) => setKey(e.target.value)} /><button className="btn" disabled={!key || !!act.busy} onClick={saveKey}>Save key</button>{keyed && <button className="btn bare" onClick={() => act.run('key', async () => onKeyed((await call('settings.setKey', { providerId: p.id, key: '' })).keyed))}>Remove</button>}</div><p className="hint" style={{ marginTop: 4 }}>Kept in this browser’s extension storage, out of reach of web pages. It is not encrypted on disk.</p></div>
        <div className="stack tight"><div className="row"><span className="label grow" style={{ margin: 0 }}>Models</span><button className="btn small" disabled={!!act.busy || !p.baseUrl} onClick={list}>{act.busy === 'list' ? 'Loading' : 'Load list'}</button></div>
          {p.models.map((m) => <div key={m.id} className="row"><span className="grow cut">{m.id} <span className="faint num">{[m.contextWindow && `${Math.round(m.contextWindow / 1000)}K context`, m.inputPrice !== undefined && `$${m.inputPrice.toFixed(2)} in`, m.outputPrice !== undefined && `$${m.outputPrice.toFixed(2)} out per 1M`].filter(Boolean).join(', ')}</span></span><label className="row hint" style={{ gap: 5 }}><input type="checkbox" checked={!!m.vision} onChange={(e) => me((x) => (x.models.find((y) => y.id === m.id)!.vision = e.target.checked))} />Images</label><button className="btn small" disabled={!!act.busy || m.embedding} onClick={() => test(m.id)}>{act.busy === `t:${m.id}` ? 'Testing' : 'Test'}</button><button className="btn small bare" onClick={() => toggle(m)}>Remove</button></div>)}
          <form className="row" onSubmit={(e) => { e.preventDefault(); if (q.trim() && !p.models.some((m) => m.id === q.trim())) { toggle(found?.find((m) => m.id === q.trim()) || { id: q.trim() }); setQ(''); } }}><input className="field grow" placeholder={found ? 'Filter, or type a model id' : 'Type a model id'} aria-label="Model id" value={q} onChange={(e) => setQ(e.target.value)} /><button className="btn" disabled={!q.trim()}>Add</button></form>
          {shown && <ul style={{ maxHeight: 220, overflowY: 'auto' }}>{shown.map((m) => <li key={m.id}><label className="row" style={{ padding: '4px 2px', cursor: 'pointer' }}><input type="checkbox" checked={p.models.some((x) => x.id === m.id)} onChange={() => toggle(m)} /><span className="cut">{m.id}</span>{m.embedding && <span className="faint">embedding</span>}{m.vision && <span className="faint">images</span>}</label></li>)}{!shown.length && <li className="hint">No match.</li>}</ul>}</div>
        <details><summary className="hint" style={{ cursor: 'pointer' }}>Extra headers and Azure</summary><div className="stack tight" style={{ marginTop: 10 }}>{p.headers.map((h, i) => <div key={i} className="row"><input className="field" aria-label="Header name" value={h.key} onChange={(e) => me((x) => (x.headers[i].key = e.target.value))} /><input className="field" aria-label="Header value" value={h.value} onChange={(e) => me((x) => (x.headers[i].value = e.target.value))} /><button className="btn small bare" onClick={() => me((x) => x.headers.splice(i, 1))}>Remove</button></div>)}<div><button className="btn small" onClick={() => me((x) => x.headers.push({ key: 'X-Header', value: '' }))}>Add header</button></div>{p.kind === 'openai' && <label><span className="label">Azure API version</span><input className="field" placeholder="Leave empty unless you use Azure OpenAI" value={p.azureApiVersion || ''} onChange={(e) => me((x) => (x.azureApiVersion = e.target.value || undefined))} /></label>}</div></details>
        <div><button className="btn small bare danger" onClick={() => confirm(`Remove ${p.label} and its key?`) && edit((s) => { s.providers = s.providers.filter((x) => x.id !== p.id); for (const t of Object.keys(s.routes) as TaskKind[]) s.routes[t] = s.routes[t].filter((r) => r.providerId !== p.id); })}>Remove provider</button></div>
      </>}
      {ok && !act.error && <p className="note" role="status">{ok}</p>}
      {act.error && <p className="note bad" role="alert">{act.error}</p>}
    </div>
  );
}

function Add({ s, edit }: { s: S; edit: Edit }) {
  const left = PROVIDER_PRESETS.filter((p) => p.id === 'openai-compatible' || !s.providers.some((x) => x.id === p.id));
  return <label><span className="label">Add a provider</span><select className="field" value="" onChange={(e) => { const p = PROVIDER_PRESETS.find((x) => x.id === e.target.value); if (p) edit((x) => { const id = x.providers.some((y) => y.id === p.id) ? `${p.id}-${Date.now().toString(36)}` : p.id; x.providers.push({ ...structuredClone(p), id, models: [] }); }); }}><option value="">Choose</option>{left.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>;
}

function Routes({ s, edit }: { s: S; edit: Edit }) {
  const all = s.providers.flatMap((p) => p.models.map((m) => ({ p, m, v: JSON.stringify({ providerId: p.id, model: m.id } as ModelRef) })));
  if (!all.length) return <p className="hint">Add a provider and choose at least one model first.</p>;
  const put = (t: TaskKind, i: number, v: string) => edit((x) => { if (!v) x.routes[t].splice(i, 1); else x.routes[t][i] = JSON.parse(v); });
  const fits = (t: TaskKind, m: ModelInfo) => (t === 'embed' ? m.embedding !== false : !m.embedding && (t !== 'vision' || m.vision !== false));
  return (
    <div className="stack">
      <div><button className="btn small" onClick={() => edit((x) => { const r = all.find((o) => !o.m.embedding); if (r) for (const t of ['classify', 'summarize', 'explain', 'chat', 'reason', 'research'] as TaskKind[]) if (!x.routes[t].length) x.routes[t] = [JSON.parse(r.v)]; })}>Use the first model for every empty task</button></div>
      {TASK_KINDS.map((t) => {
        const r = s.routes[t.id], opts = all.filter((o) => fits(t.id, o.m)), rows = t.id === 'embed' ? 1 : Math.min(3, r.length + 1);
        return <fieldset key={t.id} className="row wrap" style={{ alignItems: 'flex-start', gap: '6px 18px' }}><div style={{ flex: '1 1 220px' }}><b style={{ fontWeight: 500 }}>{t.label}</b><p className="hint">{t.hint}</p></div><div className="stack tight" style={{ flex: '1 1 280px' }}>{Array.from({ length: rows }, (_, i) => <select key={i} className="field" aria-label={`${t.label}, ${i ? `fallback ${i}` : 'first choice'}`} value={r[i] ? JSON.stringify({ providerId: r[i].providerId, model: r[i].model }) : ''} onChange={(e) => put(t.id, i, e.target.value)}><option value="">{i ? 'Add a fallback' : t.id === 'embed' ? 'On-device model' : t.id === 'vision' ? 'None' : 'Borrow from another task'}</option>{opts.map((o) => <option key={o.v} value={o.v}>{o.m.id} ({o.p.label})</option>)}</select>)}</div></fieldset>;
      })}
    </div>
  );
}

function Usage() {
  const { data, reload } = useApi('usage.get', null);
  if (!data?.length) return null;
  return <section className="stack"><div className="row"><h2 className="grow">Token use</h2><button className="btn small bare" onClick={() => call('usage.reset', null).then(reload)}>Clear</button></div><div style={{ overflowX: 'auto' }}><table className="table num"><thead><tr><th>Day</th><th>Model</th><th>Task</th><th>Calls</th><th>Failed</th><th>In</th><th>Out</th></tr></thead><tbody>{data.slice(0, 40).map((r, i) => <tr key={i}><td>{r.day}</td><td>{r.model}</td><td>{TASK_KINDS.find((t) => t.id === r.task)?.label}</td><td>{r.calls}</td><td>{r.failures || ''}</td><td>{r.estimated && '~'}{r.input.toLocaleString()}</td><td>{r.estimated && '~'}{r.output.toLocaleString()}</td></tr>)}</tbody></table></div>{data.some((r) => r.estimated) && <p className="hint">~ marks estimates for providers that do not report usage.</p>}</section>;
}
