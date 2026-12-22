import React, { useState } from 'react';
import { call } from '../core/rpc';
import type { Note } from '../core/api';
import { ago, download, host, Prose, uid, useApi } from '../ui/bits';
import { Distribution, Quality, Stats } from '../ui/attention';
import { summarizeSession } from '../gaze/attention';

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

export function Attention() {
  const { data, error } = useApi('sessions.list', null, ['sessions']), [sel, setSel] = useState<string | null>(null);
  const s = data?.find((x) => x.id === sel) || data?.[0], a = s && summarizeSession(s);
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
            <div className="half">
              <div className="stack tight"><h3>Limited estimated attention</h3>{s.trackedMs < 15_000 ? <p className="hint">The session was too short to tell.</p> : a.limited.length ? a.limited.slice(0, 6).map((b) => <p key={b.id} className="hint">{b.title}…</p>) : <p className="hint">None stand out.</p>}</div>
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
