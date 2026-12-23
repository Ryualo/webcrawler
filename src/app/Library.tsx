import React, { useEffect, useRef, useState } from 'react';
import { call } from '../core/rpc';
import type { Note } from '../core/api';
import { ago, download, host, Prose, uid, useApi } from '../ui/bits';
import { Distribution, Quality, Stats } from '../ui/attention';
import { summarizeSession, type ReadingSession } from '../gaze/attention';
import { verdicts } from '../gaze/coverage';
import { drawHeat, fixationsOf, HEAT_CSS, type HeatMode } from '../ui/heat';
import { Seg } from '../ui/bits';

export function Notes() {
  const { data, error } = useApi('notes.list', null, ['notes']), [edit, setEdit] = useState<Note | null>(null), [open, setOpen] = useState<string | null>(null);
  const blank = (): Note => ({ id: uid('note'), title: '', body: '', links: [], createdAt: Date.now(), updatedAt: Date.now() });
  return (
    <div className="page text">
      <div className="row"><h1 className="grow">Notes</h1><button className="btn main" onClick={() => setEdit(blank())}>New note</button></div>
      {error && <p className="note bad">{error}</p>}
      {edit && <form className="box stack" onSubmit={(e) => { e.preventDefault(); void call('notes.save', { note: { ...edit, title: edit.title || 'Untitled', updatedAt: Date.now() } }).then(() => setEdit(null)); }}><input className="field" placeholder="Title" aria-label="Title" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /><textarea className="field" rows={12} placeholder="Write in plain text or Markdown" aria-label="Note" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /><div className="row"><button className="btn main">Save</button><button type="button" className="btn bare" onClick={() => setEdit(null)}>Cancel</button></div></form>}
      <ul className="list">{data?.map((n) => <li key={n.id} className="stack tight"><button className="item" style={{ margin: '0 -12px', width: 'calc(100% + 24px)' }} onClick={() => setOpen(open === n.id ? null : n.id)}><b style={{ fontWeight: 600 }}>{n.title}</b><span className="hint" style={{ display: 'block' }}>{n.links[0] ? `${host(n.links[0].url) || n.links[0].title}, ` : ''}{ago(n.updatedAt)}</span></button>{open === n.id && <><Prose text={n.body} /><div className="hint">{n.links.map((l) => <div key={l.url}><a href={l.url} target="_blank" rel="noreferrer noopener">{l.title}</a></div>)}</div><div className="row"><button className="btn small" onClick={() => setEdit(n)}>Edit</button><button className="btn small" onClick={() => download(`${n.title.slice(0, 40)}.md`, `# ${n.title}\n\n${n.body}`)}>Download</button><button className="btn small bare danger" onClick={() => confirm('Delete this note?') && call('notes.delete', { id: n.id })}>Delete</button></div></>}</li>)}</ul>
      {data && !data.length && !edit && <p className="hint">Save a summary or a research report as a note, or write your own.</p>}
    </div>
  );
}

export function Chats() {
  const { data, error } = useApi('chats.list', null, ['chats']), [open, setOpen] = useState<string | null>(null);
  return (
    <div className="page text"><h1>Conversations</h1>{error && <p className="note bad">{error}</p>}
      <ul className="list">{data?.map((c) => <li key={c.id} className="stack tight"><button className="item" style={{ margin: '0 -12px', width: 'calc(100% + 24px)' }} onClick={() => setOpen(open === c.id ? null : c.id)}><b style={{ fontWeight: 600 }}>{c.title}</b><span className="hint" style={{ display: 'block' }}>{host(c.url)}, {ago(c.updatedAt)}</span></button>{open === c.id && <div className="stack">{c.messages.map((m) => (m.role === 'user' ? <div key={m.id} className="msg user">{m.content}</div> : <div key={m.id}><Prose text={m.content} /><p className="faint">{m.modelUsed}</p></div>))}<div className="row"><a className="btn small" href={c.url} target="_blank" rel="noreferrer noopener">Open page</a><button className="btn small bare danger" onClick={() => confirm('Delete this conversation?') && call('chats.delete', { id: c.id })}>Delete</button></div></div>}</li>)}</ul>
      {data && !data.length && <p className="hint">Questions you ask on a page are kept here.</p>}
    </div>
  );
}

/** The page in miniature, from the passage positions kept with the session, with the heatmap on top. */
function PageMap({ s }: { s: ReadingSession }) {
  const ref = useRef<HTMLCanvasElement>(null), wrap = useRef<HTMLDivElement>(null), [mode, setMode] = useState<HeatMode>('heat'), [msg, setMsg] = useState('');
  const blocks = s.blocks.filter((b) => b.box), H = Math.max(s.pageHeight || 0, ...blocks.map((b) => b.box![1] + b.box![3]), 600), W = s.heat.width || 1200;
  const any = fixationsOf(s).length > 0, k = 0.5;
  useEffect(() => {
    const c = ref.current;
    if (!c || !any) return;
    const dpr = Math.min(2, devicePixelRatio || 1, 12_000 / (H * k)), g = c.getContext('2d')!;
    c.width = W * k * dpr; c.height = H * k * dpr;
    const heat = document.createElement('canvas');
    heat.width = c.width; heat.height = c.height;
    drawHeat(heat, s, { x: 0, y: 0 }, k, mode, dpr);
    g.scale(dpr, dpr);
    g.fillStyle = '#f3f5f7'; g.fillRect(0, 0, W * k, H * k);
    for (const b of blocks) {
      const [x, y, w, h] = b.box!.map((v) => v * k);
      if (b.kind === 'heading') {
        g.fillStyle = '#8b96a3';
        g.fillRect(x, y + h / 2 - 3.5, Math.min(w, b.title.length * Math.min(11, h * 0.36)), 7);
        continue;
      }
      g.fillStyle = '#cfd6dd';
      if (b.kind === 'image' || b.kind === 'video') g.fillRect(x, y, w, h);
      else for (let l = y + 3; l < y + h - 2; l += 9) g.fillRect(x, l, l + 9 >= y + h - 2 && h > 18 ? w * 0.6 : w, 3.5);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(heat, 0, 0);
  }, [s, mode]);
  const show = async () => {
    setMsg('');
    const tab = await chrome.tabs.create({ url: s.url });
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 400));
      const ok = await chrome.tabs.sendMessage(tab.id, { spidarCommand: 'heat', data: s }).catch(() => null);
      if (ok) return;
      if (ok === false) return setMsg('The page moved to another address, so the heatmap was not drawn on it.');
    }
    setMsg('The page did not answer. It may block extensions.');
  };
  if (!any) return null;
  return (
    <div className="stack tight">
      <div className="row wrap"><h3 className="grow">Heatmap</h3><Seg label="Heatmap style" value={mode} options={[['heat', 'Heatmap'], ['path', 'Path']] as const} onChange={(m) => setMode(m)} /><button className="btn small" onClick={() => void show()}>Show on the real page</button></div>
      {msg && <p className="note warn">{msg}</p>}
      <div ref={wrap} className="pagemap"><canvas ref={ref} style={{ width: '100%', display: 'block' }} role="img" aria-label="Heatmap of where the gaze rested on the page. The list below gives the same data as times." /></div>
      <div className="row hint"><span>Briefly</span><span style={{ height: 8, width: 160, borderRadius: 4, background: HEAT_CSS }} /><span>Longest</span></div>
      <p className="hint">{s.rough ? 'Recorded without calibration, so spots can be off by a large part of the screen.' : s.calibrationErrorPx ? `Spots are typically off by ${s.calibrationErrorPx} px.` : ''}</p>
    </div>
  );
}

declare const chrome: any;

export function Attention() {
  const { data, error } = useApi('sessions.list', null, ['sessions']), [sel, setSel] = useState<string | null>(null);
  const s = data?.find((x) => x.id === sel) || data?.[0], a = s && summarizeSession(s);
  // Since 3.2 sessions carry reading time per passage, which does not depend on calibration.
  const timed = s?.blocks.some((b) => b.readMs !== undefined);
  const v = timed ? verdicts(s!.blocks, (id) => { const b = s!.blocks.find((x) => x.id === id)!; return { readMs: b.readMs || 0, shownMs: b.visibleMs }; }) : null;
  const gone = !s ? [] : v ? s.blocks.filter((b) => v.get(b.id) === 'skipped' && b.words >= 12 && ['paragraph', 'list', 'quote'].includes(b.kind)).sort((x, y) => y.words - x.words) : s.rough || s.trackedMs < 15_000 ? [] : a!.limited;
  return (
    <div className="page wide">
      <div className="row"><div className="grow"><h1>Attention</h1><p className="sub">Estimates from Camera Mode. They show where your gaze probably rested, not what you understood.</p></div><a className="btn" href="#camera">Camera Mode</a></div>
      {error && <p className="note bad">{error}</p>}
      {data && !data.length && <p className="hint">No sessions yet. Turn on Camera Mode and read a page for a few minutes.</p>}
      {s && a && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 250px) minmax(0, 1fr)', gap: 24, alignItems: 'start' }}>
          <ul className="stack tight">{data!.map((x) => <li key={x.id}><button className="item" aria-current={x.id === s.id} onClick={() => setSel(x.id)}><span style={{ fontWeight: 500 }}>{x.title.slice(0, 80)}</span><span className="hint" style={{ display: 'block' }}>{host(x.url)}, {ago(x.startedAt)}</span></button></li>)}</ul>
          <div className="stack" style={{ gap: 22, maxWidth: 760 }}>
            <div className="stack tight"><h2 style={{ fontSize: 20 }}><a href={s.url} target="_blank" rel="noreferrer noopener">{s.title}</a></h2></div>
            <Stats s={s} /><Quality s={s} />
            {a.reliability < 0.5 && <p className="note warn">Tracking worked for less than half of this session, so treat the figures below with care.</p>}
            <PageMap s={s} />
            <div className="half">
              <div className="stack tight"><h3>May have been missed</h3>{gone.length ? gone.slice(0, 6).map((b) => <p key={b.id} className="hint">{b.title.replace(/\s+\S*$/, '')}…</p>) : <p className="hint">{timed ? 'None. Everything passed was on screen long enough to read.' : s.rough ? 'This older session was not calibrated, so it cannot tell.' : 'None stand out.'}</p>}</div>
              <div className="stack tight"><h3>Returned to</h3>{a.revisited.length ? a.revisited.map((b) => <p key={b.id} className="hint">{b.title}… <span className="num">({b.visits} visits)</span></p>) : <p className="hint">No passage was revisited often.</p>}</div>
              <div className="stack tight"><h3>Your own answers</h3>{s.comprehension.length ? s.comprehension.map((c, i) => <p key={i} className="hint">{c.question} {{ clear: 'Yes', partly: 'Partly', unclear: 'No' }[c.answer]}</p>) : <p className="hint">None given. Comprehension is only recorded when you say so.</p>}</div>
            </div>
            <div className="stack tight"><h3>Estimated time by passage, in page order</h3><p className="hint">A full bar means about as long as a typical reader needs.</p><Distribution s={s} /></div>
            <div><button className="btn small bare danger" onClick={() => confirm('Delete this session?') && call('sessions.delete', { ids: [s.id] })}>Delete session</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
