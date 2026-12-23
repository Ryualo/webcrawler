import React, { useMemo, useRef, useState } from 'react';
import { call } from '../core/rpc';
import { freshness } from '../memory/graph';
import { toJson, toMarkdown, toPrompt } from '../memory/export';
import type { MemoryNeuron, NeuronRelationType } from '../types';
import { ago, download, host, Icon, Seg, useAction, useApi } from '../ui/bits';
import { Graph } from './Graph';

const REL: [NeuronRelationType, string][] = [['supports', 'supports'], ['contradicts', 'contradicts'], ['extends', 'extends'], ['evidence_for', 'is evidence for'], ['part_of', 'is part of'], ['related_to', 'is related to']];
const FROM: Record<string, string> = { page: 'Read on a page', user: 'Told by you', ai: 'Written by a model', research: 'Research', import: 'Imported' };

export function Memory() {
  const { data: kb, error: loadError } = useApi('memory.view', null, ['memory']);
  const clusters = useApi('memory.clusters', null, ['memory']), dups = useApi('memory.duplicates', null, ['memory']);
  const [view, setView] = useState<'map' | 'list' | 'sources'>('map'), [q, setQ] = useState(''), [hits, setHits] = useState<string[] | null>(null), [from, setFrom] = useState('all'), [group, setGroup] = useState<string | null>(null), [sel, setSel] = useState<string | null>(null), [msg, setMsg] = useState('');
  const act = useAction(), file = useRef<HTMLInputElement>(null);
  const items = useMemo(() => {
    const all = kb?.neurons || [], g = group && clusters.data?.find((c) => c.id === group)?.memberIds;
    const list = all.filter((n) => (from === 'all' || (n.origin || 'page') === from) && (!g || g.includes(n.id)));
    return hits ? hits.map((id) => list.find((n) => n.id === id)).filter((n): n is MemoryNeuron => !!n) : list;
  }, [kb, hits, from, group, clusters.data]);
  const n = kb?.neurons.find((x) => x.id === sel);
  const search = (e: React.FormEvent) => {
    e.preventDefault();
    if (!q.trim()) return setHits(null);
    void act.run('search', async () => setHits((await call('memory.recall', { query: q, limit: 30 })).map((r) => r.neuron.id)));
  };
  const save = (f: 'json' | 'md' | 'txt') => kb && download(`spidar-memory.${f}`, f === 'json' ? toJson(kb) : f === 'md' ? toMarkdown(kb) : toPrompt(kb), f === 'json' ? 'application/json' : 'text/plain');
  const bySource = useMemo(() => {
    const m = new Map<string, { title: string; ids: string[] }>();
    for (const x of items) for (const s of x.sources || []) (m.get(s.url || s.title) || m.set(s.url || s.title, { title: s.title, ids: [] }).get(s.url || s.title)!).ids.push(x.id);
    return [...m].sort((a, b) => b[1].ids.length - a[1].ids.length);
  }, [items]);

  return (
    <div className="page wide">
      <div className="row wrap"><div className="grow"><h1>Memory</h1><p className="sub">{kb ? `${kb.neurons.length} items from ${kb.totalTabsScanned} pages.` : 'Loading.'} Everything here is stored on this device.</p></div>
        <Seg label="View" value={view} onChange={setView} options={[['map', 'Map'], ['list', 'List'], ['sources', 'Sources']]} /></div>
      {(loadError || act.error) && <p className="note bad" role="alert">{loadError || act.error}</p>}
      {msg && <p className="note" role="status">{msg}</p>}
      <form className="row wrap" onSubmit={search}>
        <input className="field" style={{ flex: '1 1 260px' }} type="search" placeholder="Search by meaning or words" aria-label="Search memory" value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) setHits(null); }} />
        <select className="field" style={{ width: 'auto' }} aria-label="Origin" value={from} onChange={(e) => setFrom(e.target.value)}><option value="all">All origins</option>{Object.entries(FROM).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {clusters.data?.length ? <select className="field" style={{ width: 'auto', maxWidth: 220 }} aria-label="Topic" value={group || ''} onChange={(e) => setGroup(e.target.value || null)}><option value="">All topics</option>{clusters.data.map((c) => <option key={c.id} value={c.id}>{c.label} ({c.memberIds.length})</option>)}</select> : null}
        <button className="btn">Search</button>
      </form>
      {kb && !kb.neurons.length ? <div className="box stack"><h2>Nothing saved yet</h2><p className="sub">Read a page with SPIDAR or save a selection, and it appears here with its source.</p><div><button className="btn" onClick={() => file.current?.click()}>Import a SPIDAR export</button></div></div> : (
        <div className="two">
          <div className="stack">
            {view === 'map' && <div className="box graph"><Graph items={items} selected={sel} onSelect={setSel} /></div>}
            {view === 'map' && <p className="hint row wrap" style={{ columnGap: 18 }}><span><b style={{ color: '#4b5663' }}>━</b> similar meaning</span><span><b style={{ color: '#6cc7f0' }}>━</b> relation set by you or a model</span><span><b style={{ color: '#f0b464' }}>╍</b> possible contradiction</span><span><b style={{ color: '#86d3ac' }}>●</b> told by you</span></p>}
            {view === 'list' && <ul className="list">{items.map((x) => <li key={x.id} style={{ padding: 2 }}><button className="item" aria-current={x.id === sel} onClick={() => setSel(x.id)}><span className="row"><b className="grow cut" style={{ fontWeight: 600 }}>{x.title}</b><span className="faint">{ago(x.lastSeenAt || x.timestamp)}</span></span><span className="hint">{x.distilledInsight.slice(0, 170)}</span></button></li>)}</ul>}
            {view === 'sources' && <ul className="list">{bySource.map(([k, v]) => <li key={k}><div className="row"><span className="grow cut">{/^https?:/.test(k) ? <a href={k} target="_blank" rel="noreferrer noopener">{v.title}</a> : v.title}</span><span className="hint num">{v.ids.length} item{v.ids.length > 1 ? 's' : ''}</span></div><span className="faint">{host(k)}</span></li>)}</ul>}
            {!items.length && kb && <p className="hint">Nothing matches.</p>}
          </div>
          <div className="stack">
            {n ? <Detail key={n.id} n={n} all={kb!.neurons} onSelect={setSel} /> : <p className="box hint">Choose an item to see its source, links and history.</p>}
            {dups.data?.length ? <div className="box stack tight"><h3>Possible duplicates</h3>{dups.data.slice(0, 4).map((d) => <div key={d.a.id + d.b.id} className="stack tight"><p className="hint">“{d.a.title}” and “{d.b.title}”</p><div className="row"><button className="btn small" onClick={() => act.run('merge', () => call('memory.merge', { keep: d.a.id, drop: d.b.id }))}>Merge</button><button className="btn small bare" onClick={() => setSel(d.b.id)}>Compare</button></div></div>)}</div> : null}
            <div className="box stack tight"><h3>Tools</h3>
              <button className="btn" disabled={!!act.busy} onClick={() => act.run('links', async () => { const r = await call('memory.analyzeLinks', null); setMsg(r.checked ? `Checked ${r.checked} links, updated ${r.changed}.` : 'No unnamed links to check.'); })}>{act.busy === 'links' ? 'Checking links' : 'Name relationships with AI'}</button>
              <button className="btn" disabled={!!act.busy} onClick={() => act.run('index', async () => { const r = await call('memory.reindex', null); setMsg(r.available ? `Search index is up to date. ${r.indexed} items indexed.` : 'The embedding model is unavailable. Search uses words only.'); })}>{act.busy === 'index' ? 'Indexing' : 'Rebuild search index'}</button>
              <div className="row wrap"><button className="btn small" onClick={() => save('json')}>Export JSON</button><button className="btn small" onClick={() => save('md')}>Markdown</button><button className="btn small" onClick={() => save('txt')}>AI prompt</button></div>
              <button className="btn bare" onClick={() => file.current?.click()}>Import</button>
              <button className="btn bare danger" onClick={() => confirm(`Delete all ${kb?.neurons.length} memory items? Export first if you may want them back.`) && act.run('clear', () => call('memory.clear', null))}>Delete all</button>
            </div>
          </div>
        </div>
      )}
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void act.run('import', async () => { let data; try { data = JSON.parse(await f.text()); } catch { throw new Error('That file is not valid JSON.'); } const r = await call('memory.import', { data }); setMsg(`Imported ${r.imported} items, skipped ${r.skipped}.`); }); }} />
    </div>
  );
}

function Detail({ n, all, onSelect }: { n: MemoryNeuron; all: MemoryNeuron[]; onSelect: (id: string | null) => void }) {
  const [edit, setEdit] = useState<null | { title: string; distilledInsight: string; phrases: string }>(null), [to, setTo] = useState(''), [rel, setRel] = useState<NeuronRelationType>('supports');
  const act = useAction(), f = freshness(n);
  return (
    <article className="box stack">
      {act.error && <p className="note bad">{act.error}</p>}
      {edit ? (
        <form className="stack tight" onSubmit={(e) => { e.preventDefault(); void act.run('save', () => call('memory.update', { id: n.id, patch: { title: edit.title, distilledInsight: edit.distilledInsight, keyPhrases: edit.phrases.split(',').map((x) => x.trim()).filter(Boolean) } })).then(() => setEdit(null)); }}>
          <label><span className="label">Title</span><input className="field" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></label>
          <label><span className="label">Insight</span><textarea className="field" rows={5} value={edit.distilledInsight} onChange={(e) => setEdit({ ...edit, distilledInsight: e.target.value })} /></label>
          <label><span className="label">Key phrases</span><input className="field" value={edit.phrases} onChange={(e) => setEdit({ ...edit, phrases: e.target.value })} /></label>
          <div className="row"><button className="btn main small">Save</button><button type="button" className="btn small bare" onClick={() => setEdit(null)}>Cancel</button></div>
        </form>
      ) : (
        <>
          <div className="stack tight"><h2>{n.title}</h2><p>{n.distilledInsight}</p></div>
          {n.chunkText !== n.distilledInsight && <details><summary className="hint" style={{ cursor: 'pointer' }}>Original passage</summary><p className="hint" style={{ marginTop: 6 }}>{n.chunkText}</p></details>}
        </>
      )}
      <dl className="hint stack tight">
        <div>{FROM[n.origin || 'page']}{n.model ? `, insight by ${n.model}` : ''}{n.editedByUser ? ', edited by you' : ''}</div>
        <div className="num">Confidence {Math.round((n.confidence ?? 0.5) * 100)}%. Last seen {ago(n.lastSeenAt || n.timestamp)}{f < 0.4 ? ', may be out of date' : ''}.</div>
        {(n.sources || []).map((s, i) => <div key={i} className="cut">{s.url ? <a href={s.url} target="_blank" rel="noreferrer noopener">{s.title}</a> : s.title}</div>)}
      </dl>
      <div className="stack tight"><h3>Links</h3>
        {(n.synapseEdges || []).map((e) => { const o = all.find((x) => x.id === e.targetId); return o && <div key={e.targetId} className="row"><button className="linkrow grow" style={{ padding: '3px 6px', margin: '0 -6px' }} title={e.note} onClick={() => onSelect(o.id)}><span className="hint" style={{ color: e.relation === 'contradicts' ? 'var(--warn)' : undefined }}>{REL.find((r) => r[0] === e.relation)?.[1]}</span> {o.title}{e.relation === 'contradicts' && e.note && <span className="hint" style={{ display: 'block' }}>{e.note}</span>}</button><button className="btn bare small icon" aria-label={`Remove link to ${o.title}`} onClick={() => act.run('un', () => call('memory.unrelate', { a: n.id, b: o.id }))}><Icon n="x" /></button></div>; })}
        {!n.synapseEdges?.length && <p className="hint">No links.</p>}
        <div className="row wrap"><select className="field" style={{ width: 'auto', flex: '1 1 90px' }} aria-label="Relation" value={rel} onChange={(e) => setRel(e.target.value as any)}>{REL.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select><select className="field" style={{ flex: '2 1 120px', width: 'auto', minWidth: 0 }} aria-label="Other item" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose item</option>{all.filter((x) => x.id !== n.id).map((x) => <option key={x.id} value={x.id}>{x.title.slice(0, 60)}</option>)}</select><button className="btn small" disabled={!to} onClick={() => act.run('rel', () => call('memory.relate', { a: n.id, b: to, relation: rel })).then(() => setTo(''))}>Link</button></div>
      </div>
      <div className="row"><button className="btn small" onClick={() => setEdit({ title: n.title, distilledInsight: n.distilledInsight, phrases: n.keyPhrases.join(', ') })}>Edit</button><button className="btn small bare danger" onClick={() => confirm(`Delete “${n.title}”?`) && act.run('del', () => call('memory.delete', { ids: [n.id] })).then(() => onSelect(null))}>Delete</button></div>
    </article>
  );
}
