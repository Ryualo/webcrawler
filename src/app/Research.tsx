import React, { useState } from 'react';
import { call } from '../core/rpc';
import type { ResearchConfig, ResearchJob } from '../research/types';
import type { PageChange } from '../research/changes';
import type { WebSearchCitation } from '../types';
import { ago, Dots, download, host, Seg, Switch, uid, useAction, useApi } from '../ui/bits';

const STATUS: Record<string, string> = { running: 'Running', paused: 'Paused', done: 'Done', cancelled: 'Cancelled', failed: 'Stopped by an error' };
const PAGE: Record<string, string> = { read: 'Read', robots: 'Not allowed by robots.txt', denied: 'Access refused', unsupported: 'Not a page', error: 'Failed', thin: 'Skipped' };
const PHASE: Record<string, string> = { crawl: 'Reading pages', analyze: 'Collecting evidence', synthesize: 'Comparing sources', finished: '' };

export function Research() {
  const jobs = useApi('research.list', null, ['research']), [sel, setSel] = useState<string | null>(null);
  const cur = sel === 'new' ? null : sel || jobs.data?.[0]?.id;
  return (
    <div className="page wide">
      <div className="row"><div className="grow"><h1>Research</h1><p className="sub">SPIDAR reads permitted pages around a question, compares what they say, and keeps every statement tied to its source.</p></div>{jobs.data?.length ? <button className="btn main" onClick={() => setSel('new')}>New research</button> : null}</div>
      {jobs.error && <p className="note bad">{jobs.error}</p>}
      {jobs.data && (sel === 'new' || !jobs.data.length) ? <Start onStarted={setSel} /> : jobs.data && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 250px) minmax(0, 1fr)', gap: 24, alignItems: 'start' }}>
          <ul className="stack tight">{jobs.data.map((j) => <li key={j.id}><button className="item" aria-current={j.id === cur} onClick={() => setSel(j.id)}><span style={{ fontWeight: 500 }}>{j.config.objective.slice(0, 90)}</span><span className="hint" style={{ display: 'block' }}>{STATUS[j.status]}, {j.read} read, {ago(j.createdAt)}</span></button></li>)}</ul>
          {cur && <Job key={cur} id={cur} onDeleted={() => setSel(null)} />}
        </div>
      )}
    </div>
  );
}

function Start({ onStarted }: { onStarted: (id: string) => void }) {
  const [c, set] = useState<ResearchConfig>({ objective: '', seeds: [], depth: 1, maxPages: 12, allowedDomains: [], anyDomain: false, delayMs: 1000 });
  const [seeds, setSeeds] = useState(''), [domains, setDomains] = useState(''), [found, setFound] = useState<WebSearchCitation[] | null>(null), act = useAction();
  const up = (p: Partial<ResearchConfig>) => set({ ...c, ...p }), num = (v: string, d: number) => (Number.isFinite(Number(v)) && v !== '' ? Number(v) : d);
  const has = (u: string) => seeds.split(/\s+/).includes(u);
  return (
    <form className="box stack" style={{ maxWidth: 760 }} onSubmit={(e) => { e.preventDefault(); void act.run('start', async () => onStarted((await call('research.start', { config: { ...c, seeds: seeds.split(/[\s,]+/).filter(Boolean), allowedDomains: domains.split(/[\s,]+/).filter(Boolean) } })).id)); }}>
      <label><span className="label">What do you want to find out?</span><textarea className="field" rows={2} required value={c.objective} onChange={(e) => up({ objective: e.target.value })} /></label>
      <div><label><span className="label">Start from these pages</span><textarea className="field" rows={3} placeholder="One address per line" value={seeds} onChange={(e) => setSeeds(e.target.value)} /></label>
        <div className="row wrap" style={{ marginTop: 8 }}><button type="button" className="btn small" disabled={!c.objective.trim() || !!act.busy} onClick={() => act.run('find', async () => setFound(await call('research.find', { query: c.objective })))}>{act.busy === 'find' ? 'Searching' : 'Suggest sources'}</button><span className="hint">Sends your question to Wikipedia and Crossref.</span></div>
        {found && <ul className="list" style={{ marginTop: 8 }}>{found.map((f) => <li key={f.url}><label className="switch"><input type="checkbox" checked={has(f.url)} onChange={() => setSeeds(has(f.url) ? seeds.split(/\s+/).filter((x) => x !== f.url).join('\n') : `${seeds.trim()}\n${f.url}`.trim())} /><span><b style={{ fontWeight: 500 }}>{f.title}</b><span className="hint" style={{ display: 'block' }}>{f.snippet}</span></span></label></li>)}{!found.length && <li className="hint">Nothing found.</li>}</ul>}</div>
      <div className="half">
        <label><span className="label">Page limit</span><input className="field num" type="number" min={1} max={100} value={c.maxPages} onChange={(e) => up({ maxPages: num(e.target.value, 12) })} /></label>
        <label><span className="label">Link depth</span><input className="field num" type="number" min={0} max={4} value={c.depth} onChange={(e) => up({ depth: num(e.target.value, 1) })} /></label>
        <label><span className="label">Seconds between requests</span><input className="field num" type="number" min={0.5} max={30} step={0.5} value={c.delayMs / 1000} onChange={(e) => up({ delayMs: num(e.target.value, 1) * 1000 })} /></label>
      </div>
      <Switch on={c.anyDomain} set={(anyDomain) => up({ anyDomain })} label="Follow links to other sites" hint="Off keeps the crawl on the sites you start from." />
      {!c.anyDomain && <label><span className="label">Allowed sites</span><input className="field" placeholder="Leave empty for the starting sites" value={domains} onChange={(e) => setDomains(e.target.value)} /></label>}
      {act.error && <p className="note bad" role="alert">{act.error}</p>}
      <div><button className="btn main" disabled={!!act.busy}>Start research</button></div>
      <p className="hint">robots.txt, logins and paywalls are respected. Pages are fetched without your cookies.</p>
    </form>
  );
}

const reportMd = (j: ResearchJob) => {
  const src = [...new Set([...(j.report?.findings.flatMap((f) => f.sources) || []), ...(j.report?.conflicts.flatMap((c) => c.positions.map((p) => p.source)) || [])])], n = (u: string) => `[${src.indexOf(u) + 1}]`;
  return `# ${j.config.objective}\n\n${j.report!.summary}\n\n## Findings\n\n${j.report!.findings.map((f) => `- ${f.text} ${f.sources.map(n).join('')}`).join('\n')}\n${j.report!.conflicts.length ? `\n## Where sources differ\n\n${j.report!.conflicts.map((c) => `- ${c.topic}\n${c.positions.map((p) => `  - ${p.text} ${n(p.source)}`).join('\n')}`).join('\n')}\n` : ''}${j.report!.gaps.length ? `\n## Open questions\n\n${j.report!.gaps.map((g) => `- ${g}`).join('\n')}\n` : ''}\n## Sources\n\n${src.map((u, i) => `${i + 1}. ${j.pages.find((p) => p.url === u)?.title || u}. ${u}`).join('\n')}\n\nCompiled ${new Date(j.report!.at).toISOString().slice(0, 10)} by ${j.report!.by}.\n`;
};

function Job({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const { data: j } = useApi('research.get', { id }, ['research']), [tab, setTab] = useState<'report' | 'insights' | 'sources'>('report'), [changes, setChanges] = useState<{ url: string; title: string; change: PageChange }[] | null>(null), [saved, setSaved] = useState(false), act = useAction();
  if (!j) return <Dots label="Loading" />;
  const read = j.pages.filter((p) => p.status === 'read').length, r = j.report, order = [...new Set(r?.findings.flatMap((f) => f.sources) || [])];
  const Cite = ({ u }: { u: string }) => <a href={u} target="_blank" rel="noreferrer noopener" title={j.pages.find((p) => p.url === u)?.title}>{host(u)}{order.filter((x) => host(x) === host(u)).length > 1 ? ` ${order.filter((x) => host(x) === host(u)).indexOf(u) + 1}` : ''}</a>;
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="stack tight"><h2 style={{ fontSize: 20 }}>{j.config.objective}</h2>
        {j.status === 'running' ? <><div className="bar"><i style={{ width: `${j.phase === 'crawl' ? (read / j.config.maxPages) * 70 : j.phase === 'analyze' ? 80 : 93}%` }} /></div><p className="hint" role="status">{PHASE[j.phase]}. {read} of up to {j.config.maxPages} read, {j.frontier.length} waiting. {j.current && <span className="cut">{j.current}</span>}</p></> : <p className="hint">{STATUS[j.status]}. {read} pages read, {j.pages.length - read} not used.</p>}
        {j.error && <p className="note bad">{j.error}</p>}
        <div className="row wrap">
          {j.status === 'running' && <button className="btn small" onClick={() => call('research.cancel', { id })}>Cancel</button>}
          {(j.status === 'failed' || j.status === 'cancelled') && j.phase !== 'finished' && <button className="btn small main" onClick={() => call('research.resume', { id })}>Continue</button>}
          {r && <button className="btn small" onClick={() => download('research-report.md', reportMd(j))}>Download report</button>}
          {r && <button className="btn small" disabled={saved} onClick={() => act.run('note', () => call('notes.save', { note: { id: uid('note'), title: j.config.objective, body: reportMd(j), links: order.map((url) => ({ url, title: j.pages.find((p) => p.url === url)?.title || url })), createdAt: Date.now(), updatedAt: Date.now() } })).then(() => setSaved(true))}>{saved ? 'Saved to notes' : 'Save to notes'}</button>}
          {r && <button className="btn small" disabled={!!act.busy} onClick={() => act.run('re', async () => setChanges(await call('research.recheck', { id })))}>{act.busy === 're' ? 'Checking sources' : 'Check for changes'}</button>}
          <button className="btn small bare danger" onClick={() => confirm('Delete this research? Items saved to memory stay.') && call('research.delete', { id }).then(onDeleted)}>Delete</button>
        </div>
        {act.error && <p className="note bad">{act.error}</p>}
      </div>
      {changes && <div className={`note ${changes.length ? 'warn' : ''}`}>{changes.length ? <ul className="stack tight">{changes.map((c) => <li key={c.url}><a href={c.url} target="_blank" rel="noreferrer noopener">{c.title}</a>: {[c.change.numbers.length && `${c.change.numbers.map((n) => `${n.from.join(', ')} is now ${n.to.join(', ')}`).join('; ')}`, c.change.added.length && `${c.change.added.length} new passages`, c.change.removed.length && `${c.change.removed.length} removed`, c.change.headings.length && `${c.change.headings.length} headings changed`, c.change.reworded.length && `${c.change.reworded.length} reworded`].filter(Boolean).join('. ')}</li>)}</ul> : 'No meaningful changes since the last check.'}</div>}
      <div><Seg label="Section" value={tab} onChange={setTab} options={[['report', 'Report'], ['insights', 'Insights'], ['sources', 'Sources']]} /></div>
      {tab === 'report' && (r ? (
        <div className="stack" style={{ gap: 20 }}>
          <p className="lead" style={{ maxWidth: '68ch' }}>{r.summary}</p>
          {r.findings.length > 0 && <div className="stack tight"><h2>Findings</h2><ul className="list">{r.findings.map((f, i) => <li key={i}>{f.text} <span className="hint">{f.sources.map((u, k) => <React.Fragment key={u}>{k > 0 && ', '}<Cite u={u} /></React.Fragment>)}</span></li>)}</ul></div>}
          {r.conflicts.length > 0 && <div className="stack tight"><h2>Where sources differ</h2><ul className="list">{r.conflicts.map((c, i) => <li key={i} className="stack tight"><b style={{ fontWeight: 600, color: 'var(--warn)' }}>{c.topic}</b>{c.positions.map((p, k) => <p key={k}>{p.text} <span className="hint"><Cite u={p.source} /></span></p>)}</li>)}</ul></div>}
          {r.gaps.length > 0 && <div className="stack tight"><h2>Open questions</h2><ul className="prose" style={{ paddingLeft: 18, listStyle: 'disc' }}>{r.gaps.map((g, i) => <li key={i}>{g}</li>)}</ul></div>}
          <p className="faint">Compiled by {r.by}.</p>
        </div>
      ) : <p className="hint">The report appears when the sources have been compared.</p>)}
      {tab === 'insights' && <ul className="list">{j.pages.flatMap((p) => p.claims.map((c, i) => <li key={p.url + i}><p>{c.text}</p>{c.quote !== c.text && <p className="hint">“{c.quote}”</p>}<p className="faint"><a href={c.sourceUrl} target="_blank" rel="noreferrer noopener">{c.sourceTitle}</a></p></li>))}{!j.pages.some((p) => p.claims.length) && <li className="hint">No evidence collected yet.</li>}</ul>}
      {tab === 'sources' && <table className="table"><thead><tr><th>Page</th><th>Result</th><th>Relevance</th></tr></thead><tbody>{j.pages.map((p) => <tr key={p.url}><td><a href={p.url} target="_blank" rel="noreferrer noopener">{p.title}</a><div className="faint cut" style={{ maxWidth: 420 }}>{p.url}</div></td><td>{PAGE[p.status]}{p.note && <div className="faint">{p.note}</div>}</td><td className="num">{p.status === 'read' ? `${Math.round(p.relevance * 100)}%` : ''}</td></tr>)}</tbody></table>}
    </div>
  );
}
