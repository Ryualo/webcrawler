/** A clean page to read with SPIDAR: from an address, pasted text or the sample. */
import React, { useEffect, useRef, useState } from 'react';
import type { Companion } from '../companion/controller';
import { mountCompanion } from '../companion/mount';
import { call } from '../core/rpc';
import type { PageBlock } from '../page/types';
import { useAction } from '../ui/bits';

type Doc = { title: string; url?: string; blocks: Pick<PageBlock, 'kind' | 'text' | 'level'>[] };
const SAMPLE: Doc = {
  title: 'How an orb web works',
  blocks: ([
    ['paragraph', 'An orb-weaving spider builds one of the most economical traps in nature. A garden spider can finish a web in under an hour, using a fraction of a milligram of silk, and many species take it down and eat it before building another.'],
    ['heading', 'Two silks, two jobs'],
    ['paragraph', 'The frame and the radial threads are made of dragline silk, which is stiff and strong. The spiral that catches prey is made of a different protein and behaves differently: it can stretch to several times its length before it breaks.'],
    ['paragraph', 'This division matters because a flying insect carries kinetic energy that has to go somewhere. Stiff radial threads absorb most of it, while the elastic spiral keeps the insect from bouncing out. A web made only of strong silk would act like a trampoline.'],
    ['heading', 'Glue that prefers damp air'],
    ['paragraph', 'Capture threads are covered in microscopic droplets of glue. The droplets hold salts that pull water from the air, so the glue stays soft and sticky. In very dry air it stiffens, and in very humid air it can become too runny to hold prey.'],
    ['heading', 'Reading vibrations'],
    ['paragraph', 'Most orb weavers see poorly. They sit at the hub with a leg on each radial thread and learn what has landed from the vibrations. Wind, a struggling fly and a courting male each produce a different pattern, and the spider responds to each in its own way.'],
    ['paragraph', 'Experiments that change the tension of single threads show that spiders pay more attention to the tighter ones. In effect, the spider tunes the web to decide where it listens most closely.']
  ] as const).map(([kind, text]) => ({ kind, text, level: kind === 'heading' ? 2 : undefined }))
};

const parse = (t: string): Doc => {
  const parts = t.split(/\n\s*\n|\n(?=#{1,4}\s)/).map((x) => x.trim()).filter(Boolean);
  const first = parts[0]?.replace(/^#+\s*/, '') || 'Pasted text', titled = parts.length > 1 && first.length < 120 && !/[.!?]$/.test(first);
  return { title: titled ? first : 'Pasted text', blocks: (titled ? parts.slice(1) : parts).map((x) => { const h = x.match(/^(#{1,4})\s+(.*)$/s); return h ? { kind: 'heading' as const, level: Math.max(2, h[1].length), text: h[2] } : { kind: 'paragraph' as const, text: x }; }) };
};

export function Read() {
  const [doc, setDoc] = useState<Doc>(SAMPLE), [url, setUrl] = useState(''), [text, setText] = useState(''), [open, setOpen] = useState(false), [ready, setReady] = useState(false), act = useAction(), ref = useRef<HTMLElement>(null), c = useRef<Companion | null>(null);
  useEffect(() => {
    let off: (() => void) | null = null, gone = false;
    void mountCompanion(() => ref.current).then((m) => { if (gone) return m.unmount(); off = m.unmount; c.current = m.c; setReady(true); }, (e) => act.setError(e.message));
    return () => { gone = true; c.current = null; setReady(false); off?.(); };
  }, [doc]);
  return (
    <div className="page text">
      <form className="row wrap" onSubmit={(e) => { e.preventDefault(); if (url.trim()) void act.run('open', async () => { const p = await call('page.fetch', { url }); setDoc({ title: p.title, url: p.url, blocks: p.blocks }); }); }}>
        <input className="field" style={{ flex: '1 1 240px' }} placeholder="Page address" aria-label="Page address" value={url} onChange={(e) => setUrl(e.target.value)} /><button className="btn" disabled={!url.trim() || !!act.busy}>{act.busy ? 'Opening' : 'Open'}</button><button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>Paste text</button><button type="button" className="btn main" disabled={!ready} onClick={() => c.current?.read()}>Read it</button>
      </form>
      {open && <form className="stack tight" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { setDoc(parse(text)); setOpen(false); } }}><textarea className="field" rows={8} aria-label="Text to read" value={text} onChange={(e) => setText(e.target.value)} /><div className="row"><button className="btn main" disabled={!text.trim()}>Use this text</button><button type="button" className="btn bare" onClick={() => { setDoc(SAMPLE); setOpen(false); }}>Show the sample</button></div></form>}
      {act.error && <p className="note bad" role="alert">{act.error}</p>}
      <article className="reader" ref={ref}>
        <h1>{doc.title}</h1>{doc.url && <a className="hint" href={doc.url} target="_blank" rel="noreferrer noopener">{doc.url}</a>}
        {doc.blocks.map((b, i) => { if (i === 0 && b.kind === 'heading' && b.text === doc.title) return null; if (b.kind === 'heading') { const H = `h${Math.min(4, Math.max(2, b.level || 2))}` as 'h2'; return <H key={i}>{b.text}</H>; } if (b.kind === 'code' || b.kind === 'table') return <pre key={i}>{b.text}</pre>; if (b.kind === 'quote') return <blockquote key={i}>{b.text}</blockquote>; if (b.kind === 'image') return null; return <p key={i}>{b.text}</p>; })}
      </article>
    </div>
  );
}
