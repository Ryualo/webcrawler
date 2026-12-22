/** The companion's interface. Renders controller state; holds no logic of its own. */
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ExplainLevel } from '../types';
import type { Suggestion } from '../core/api';
import { describeState } from '../spider/behavior';
import { Distribution, Quality, Stats } from '../ui/attention';
import { ago, Dots, Icon, Mark, Prose, Seg } from '../ui/bits';
import type { Companion, State, Tab } from './controller';
import { drawHeat } from './gazeSession';

const LEVELS: [ExplainLevel, string][] = [['simple', 'Simple'], ['detailed', 'Detailed'], ['technical', 'Technical'], ['steps', 'Steps'], ['example', 'Example']];
const KINDS: Record<Suggestion['kind'], string> = { term: 'Term', connection: 'Connection', conflict: 'Possible conflict', concept: 'Key idea', question: 'Check yourself', complex: 'Dense passage', missing: 'Missing context', followup: 'Look into next' };
type P = { c: Companion; s: State };

export function View({ c }: { c: Companion }) {
  const s = useSyncExternalStore(c.subscribe, c.snapshot);
  if (!s.settings) return null;
  const cam = s.gaze.phase === 'running' || s.gaze.phase === 'starting';
  return (
    <>
      {s.heat && c.session && <Heat c={c} />}
      {s.menu && <Menu c={c} s={s} />}
      {s.selection && !s.menu && <SelectionBar c={c} s={s} />}
      {s.crawl && <Hud c={c} s={s} />}
      {s.nudge && !s.panel && <Nudge c={c} s={s} />}
      {cam && <div className="pop cam" role="status"><span>{s.gaze.phase === 'starting' ? 'Camera starting' : 'Camera on'}</span><button className="btn small" onClick={() => c.camera(false)}>Stop</button></div>}
      {s.panel && <Panel c={c} s={s} />}
      {s.toast && <div className="pop toast" role="status">{s.toast}</div>}
    </>
  );
}

function Heat({ c }: { c: Companion }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = 0;
      const el = ref.current, s = c.session;
      if (!el || !s) return;
      if (el.width !== innerWidth || el.height !== innerHeight) (el.width = innerWidth), (el.height = innerHeight);
      drawHeat(el, s.heat, { x: scrollX, y: scrollY });
    };
    const ask = () => (raf ||= requestAnimationFrame(draw));
    ask();
    const t = setInterval(ask, 500);
    addEventListener('scroll', ask, { passive: true });
    return () => (clearInterval(t), removeEventListener('scroll', ask), cancelAnimationFrame(raf));
  }, [c]);
  return <canvas ref={ref} className="heat" aria-hidden="true" />;
}

/** Keeps a popover beside its anchor and inside the window. */
function usePlace(at: { x: number; y: number; gap: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const e = ref.current!, w = e.offsetWidth, h = e.offsetHeight;
    const right = at.x + at.gap + w < innerWidth - 8;
    e.style.left = `${Math.max(8, right ? at.x + at.gap : at.x - at.gap - w)}px`;
    e.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, at.y - h / 2))}px`;
  });
  return ref;
}

function Menu({ c, s }: P) {
  const p = c.actor?.position || { x: 80, y: innerHeight - 80 };
  const ref = usePlace({ ...p, gap: 60 });
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
    const close = (e: PointerEvent) => !e.composedPath().includes(ref.current!) && !e.composedPath().includes(c.actor?.hit as any) && c.toggleMenu(false);
    addEventListener('pointerdown', close, true);
    return () => removeEventListener('pointerdown', close, true);
  }, []);
  const go = (icon: string, label: string, f: () => void, pressed?: boolean) => <button type="button" aria-pressed={pressed} onClick={() => (c.toggleMenu(false), f())}><Icon n={icon} />{label}</button>;
  return (
    <div ref={ref} className="pop menu" role="menu" aria-label="SPIDAR">
      {go('walk', 'Read this page', () => c.read('page'))}
      {go('eye', 'Read what’s visible', () => c.read('visible'))}
      {go('chat', 'Ask a question', () => c.open('ask'))}
      {go('spark', 'Suggestions', () => c.open('notes'))}
      {go('read', s.follow ? 'Stop following' : 'Follow along', () => c.toggleFollow(), s.follow)}
      <hr />
      {go('cam', s.gaze.phase === 'running' ? 'Attention' : 'Camera Mode', () => (s.gaze.phase === 'running' ? c.open('attention') : c.openApp('camera')))}
      {go('brain', 'Memory', () => c.openApp('memory'))}
      {go('gear', 'Settings', () => c.openApp('settings'))}
    </div>
  );
}

function SelectionBar({ c, s }: P) {
  const { text, blockId, rect } = s.selection!;
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const e = ref.current!, below = rect.bottom + 10 + e.offsetHeight < innerHeight;
    e.style.left = `${Math.max(8, Math.min(innerWidth - e.offsetWidth - 8, rect.left))}px`;
    e.style.top = `${below ? rect.bottom + 8 : Math.max(8, rect.top - e.offsetHeight - 8)}px`;
  });
  // Keep the page's selection while clicking.
  return (
    <div ref={ref} className="pop selbar" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
      <button className="btn bare small" onClick={() => c.explain(text, blockId)}>Explain</button>
      <button className="btn bare small" onClick={() => c.ask(`What should I know about this? “${text.slice(0, 1500)}”`, blockId ? [blockId] : [])}>Ask</button>
      <button className="btn bare small" onClick={() => c.save(text)}>Save</button>
      <button className="btn bare small" onClick={() => c.handoff('outline')}>Outline</button>
    </div>
  );
}

function Hud({ c, s }: P) {
  const k = s.crawl!, speed = s.settings!.spider.speed;
  return (
    <div className="pop hud" role="region" aria-label="Reading progress">
      <div className="row"><span className="grow cut" style={{ fontWeight: 500 }}>{k.heading}</span><span className="hint num">{k.done} of {k.total}</span></div>
      <div className="bar"><i style={{ width: `${(k.done / k.total) * 100}%` }} /></div>
      <div className="row">
        <button className="btn small" onClick={() => c.pauseCrawl()}><Icon n={k.paused ? 'play' : 'pause'} />{k.paused ? 'Continue' : 'Pause'}</button>
        <button className="btn small bare" onClick={() => c.stopCrawl()}>Stop</button>
        <label className="row hint grow" style={{ justifyContent: 'center' }}>Speed<input type="range" min={0.5} max={3} step={0.25} defaultValue={speed} aria-valuetext={`${speed}×`} onChange={(e) => void c.setSpeed(Number(e.target.value))} style={{ width: 84, accentColor: 'var(--accent)' }} /><span className="num">{speed}×</span></label>
        <button className="btn small main" onClick={() => c.skipToSummary()}>Show summary</button>
      </div>
    </div>
  );
}

function Nudge({ c, s }: P) {
  const n = s.nudge!, ref = usePlace({ ...(c.actor?.position || { x: 80, y: innerHeight - 80 }), gap: 66 });
  return (
    <div ref={ref} className="pop nudge stack tight" role="status">
      <span className={`kind ${n.kind === 'conflict' ? 'warn' : ''}`}>{n.title}</span>
      <p>{n.detail}</p>
      <div className="row">
        {n.blockId && <button className="btn small" onClick={() => c.goTo(n.blockId!)}>Show me</button>}
        {n.url && <a className="btn small" href={n.url} target="_blank" rel="noreferrer noopener">Open source</a>}
        <button className="btn small bare" onClick={c.dismissNudge}>Dismiss</button>
      </div>
    </div>
  );
}

const TABS: [Tab, string][] = [['summary', 'Summary'], ['explain', 'Explain'], ['ask', 'Ask'], ['notes', 'Notes'], ['attention', 'Attention']];

function Panel({ c, s }: P) {
  const [draft, setDraft] = useState('');
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (s.tab === 'ask') body.current?.scrollTo({ top: 1e9 });
  }, [s.chat.length, s.streaming, s.tab]);
  const send = () => {
    if (!draft.trim()) return;
    void c.ask(draft);
    setDraft('');
  };
  return (
    <aside className="pop panel" aria-label="SPIDAR" onKeyDown={(e) => e.stopPropagation()}>
      <header>
        <Mark size={22} />
        <span className="grow" aria-live="polite" style={{ fontWeight: 600 }}>{describeState[s.spider]}</span>
        <button className="btn bare icon" aria-label="Open SPIDAR app" title="Open SPIDAR app" onClick={() => c.openApp('memory')}><Icon n="library" /></button>
        <button className="btn bare icon" aria-label="Close panel" onClick={() => c.close()}><Icon n="x" /></button>
      </header>
      <nav role="tablist">{TABS.map(([t, l]) => <button key={t} role="tab" aria-selected={s.tab === t} onClick={() => c.setTab(t)}>{l}{t === 'notes' && s.suggestions.length ? ` ${s.suggestions.length}` : ''}</button>)}</nav>
      <div className="body" ref={body} role="tabpanel">
        {s.error && <div className="note bad row" role="alert" style={{ marginBottom: 14, alignItems: 'flex-start' }}><span className="grow">{s.error}</span><button className="btn bare small" onClick={c.dismissError}>Dismiss</button></div>}
        {s.tab === 'summary' && <Summary c={c} s={s} />}
        {s.tab === 'explain' && <Explain c={c} s={s} />}
        {s.tab === 'ask' && <Chat c={c} s={s} />}
        {s.tab === 'notes' && <Notes c={c} s={s} />}
        {s.tab === 'attention' && <Attention c={c} s={s} />}
      </div>
      {s.tab === 'ask' && (
        <form className="ask" onSubmit={(e) => (e.preventDefault(), send())}>
          <textarea className="field" rows={2} style={{ resize: 'none' }} placeholder="Ask about this page or anything you’ve saved" aria-label="Question" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && (e.preventDefault(), send())} />
          {s.streaming !== null ? <button type="button" className="btn icon" aria-label="Stop answer" onClick={() => c.stopAsking()}><Icon n="stop" /></button> : <button className="btn main icon" aria-label="Send question" disabled={!draft.trim()}><Icon n="send" /></button>}
        </form>
      )}
    </aside>
  );
}

function Summary({ c, s }: P) {
  const r = s.summary, ch = s.change;
  return (
    <div className="stack">
      {ch && (
        <details className="note warn" open>
          <summary style={{ cursor: 'pointer', fontWeight: 500 }}>Changed since you were here {ago(ch.since)}</summary>
          <ul className="stack tight" style={{ marginTop: 8 }}>
            {ch.numbers.slice(0, 4).map((n, i) => <li key={'n' + i}>{n.from.join(', ')} is now {n.to.join(', ')}: {n.after.slice(0, 140)}</li>)}
            {ch.headings.slice(0, 3).map((h, i) => <li key={'h' + i}>{h.before && h.after ? `Heading “${h.before}” became “${h.after}”` : h.after ? `New section: ${h.after}` : `Section removed: ${h.before}`}</li>)}
            {ch.added.slice(0, 3).map((t, i) => <li key={'a' + i}>New: {t.slice(0, 160)}</li>)}
            {ch.removed.slice(0, 3).map((t, i) => <li key={'r' + i}>Removed: {t.slice(0, 160)}</li>)}
            {ch.reworded.length > 0 && <li>{ch.reworded.length} passage{ch.reworded.length > 1 ? 's' : ''} reworded</li>}
          </ul>
        </details>
      )}
      {s.busy === 'summary' && <Dots label="Writing the summary" />}
      {!r && s.busy !== 'summary' && !s.crawl && (
        <div className="stack">
          <p className="hint">The spider walks through the page, marks key phrases and brings back a summary.</p>
          <div className="row wrap"><button className="btn main" onClick={() => c.read('page')}>Read this page</button><button className="btn" onClick={() => c.read('visible')}>Only what’s visible</button></div>
        </div>
      )}
      {r && (
        <>
          <p className="lead">{r.coreThesis}</p>
          <ul className="points">{r.executiveBullets.map((b, i) => { const id = r.bulletBlocks?.[i]?.[0]; return <li key={i}><button type="button" disabled={!id} title={id ? 'Show in page' : undefined} onClick={() => id && c.goTo(id)}>{b}</button></li>; })}</ul>
          {r.keyInsights.length > 0 && <div className="sect stack tight"><h3>Worth noticing</h3><Prose text={r.keyInsights.map((k) => `- ${k}`).join('\n')} /></div>}
          {r.actionItems.length > 0 && <div className="sect stack tight"><h3>Questions it raises</h3><ul className="points">{r.actionItems.map((q, i) => <li key={i}><button type="button" onClick={() => c.ask(q)}>{q}</button></li>)}</ul></div>}
          <p className="faint">{r.generatedBy}. {r.metrics.wordCount.toLocaleString()} words read.</p>
          <div className="row wrap"><button className="btn small" onClick={() => c.read('page')}>Read again</button><button className="btn small" onClick={() => c.saveNote(r.title, [r.coreThesis, ...r.executiveBullets.map((b) => `- ${b}`)].join('\n'))}>Save as note</button><button className="btn small" onClick={() => c.handoff('outline')}>Use in outline</button></div>
        </>
      )}
      <Find c={c} s={s} />
    </div>
  );
}

function Find({ c, s }: P) {
  return (
    <form className="sect row" onSubmit={(e) => (e.preventDefault(), void c.findNext())}>
      <input className="field grow" placeholder="Find a phrase" aria-label="Find a phrase on the page" value={s.find?.query || ''} onChange={(e) => c.find(e.target.value)} />
      {s.find && <span className="hint num">{s.find.count ? `${Math.max(1, s.find.index + 1)}/${s.find.count}` : 'None'}</span>}
      <button className="btn" disabled={!s.find?.count}>Next</button>
    </form>
  );
}

function Explain({ c, s }: P) {
  const top = s.explanations[0];
  const passages = c.page.blocks.filter((b) => (['paragraph', 'list', 'quote', 'table', 'code'].includes(b.kind) && b.words > 12) || (b.kind === 'image' && s.settings!.visionConfigured));
  return (
    <div className="stack">
      <Seg label="Explanation level" value={s.level} options={LEVELS} onChange={(l) => (c.setLevel(l), top && void c.explain(top.chunkText, top.blockId, l))} />
      {s.busy === 'explain' && <Dots label="Working through it" />}
      {!s.explanations.length && s.busy !== 'explain' && <p className="hint">Select text on the page and choose Explain, or pick a passage below.</p>}
      {s.explanations.map((e, i) => (
        <article key={e.chunkText + e.level} className="sect stack tight">
          <button type="button" className="linkrow hint cut" style={{ margin: '0 -10px', width: 'calc(100% + 20px)' }} disabled={!e.blockId} onClick={() => e.blockId && c.goTo(e.blockId)}>“{e.chunkText}”</button>
          <p style={{ fontWeight: 500 }}>{e.naturalSummary}</p>
          {i === 0 && (
            <>
              <Prose text={e.plainExplanation} />
              {e.steps?.length ? <Prose text={e.steps.map((x, k) => `${k + 1}. ${x}`).join('\n')} /> : null}
              {e.whyItMatters && <p><b>Why it matters.</b> {e.whyItMatters}</p>}
              {e.terms?.length ? <dl className="stack tight">{e.terms.map((t) => <div key={t.term}><dt style={{ fontWeight: 600, display: 'inline' }}>{t.term}. </dt><dd style={{ display: 'inline' }}>{t.meaning}</dd></div>)}</dl> : null}
              {e.keyPhrases.length > 0 && <p className="hint">Key phrases: {e.keyPhrases.join(', ')}</p>}
            </>
          )}
          <p className="faint">{e.generatedBy}{e.neuronId ? '. Saved to memory.' : ''}</p>
        </article>
      ))}
      {passages.length > 0 && <details className="sect" open={!s.explanations.length}><summary className="hint" style={{ cursor: 'pointer' }}>Passages on this page</summary><ul className="points" style={{ marginTop: 6 }}>{passages.slice(0, 40).map((b) => <li key={b.id}><button type="button" onClick={() => c.explain(b.text || 'Image', b.id)}>{b.kind === 'image' ? `Image: ${b.text || 'no description'}` : b.text.slice(0, 120)}</button></li>)}</ul></details>}
    </div>
  );
}

function Chat({ c, s }: P) {
  return (
    <div className="stack" aria-live="polite">
      {!s.chat.length && <p className="hint">Answers use this page first, then your memory. Tell SPIDAR a fact, such as “Remember that Ana leads the audit”, and it keeps it.</p>}
      {s.chat.map((m) => m.role === 'user' ? <div key={m.id} className="msg user">{m.content}</div> : (
        <div key={m.id} className="stack tight">
          <Prose text={m.content} />
          {m.citedBlocks?.length ? <div className="row wrap">{m.citedBlocks.slice(0, 5).map((id, i) => <button key={id} className="btn small" onClick={() => c.goTo(id)}>Passage {i + 1}</button>)}</div> : null}
          {m.webSources?.length ? <ul className="stack tight hint">{m.webSources.map((w) => <li key={w.url}><a href={w.url} target="_blank" rel="noreferrer noopener">{w.title}</a></li>)}</ul> : null}
          <p className="faint">{m.modelUsed}</p>
        </div>
      ))}
      {s.streaming !== null && (s.streaming ? <Prose text={s.streaming.replace(/\s*\[(?:b\d+|M\d+)[^\]]*\]?/g, '')} /> : <Dots label="Thinking" />)}
    </div>
  );
}

function Notes({ c, s }: P) {
  if (!s.suggestions.length) return <p className="hint">{s.settings!.proactive.enabled ? 'Nothing worth pointing out here yet. SPIDAR stays quiet unless it finds a link to your memory, a conflicting figure or a passage that needs help.' : 'Suggestions are off. You can turn them on in Settings.'}</p>;
  return (
    <ul className="stack">
      {s.suggestions.map((n) => (
        <li key={n.id} className="sect stack tight">
          <span className={`kind ${n.kind === 'conflict' ? 'warn' : ''}`}>{KINDS[n.kind]}</span>
          <h3>{n.title}</h3><p>{n.detail}</p>
          <div className="row wrap">
            {n.blockId && <button className="btn small" onClick={() => c.goTo(n.blockId!)}>Show in page</button>}
            {n.kind === 'question' && <button className="btn small" onClick={() => c.ask(n.detail)}>Discuss</button>}
            {n.url && <a className="btn small" href={n.url} target="_blank" rel="noreferrer noopener">Open source</a>}
            <button className="btn small bare" onClick={() => c.dropSuggestion(n.id)}>Dismiss</button>
          </div>
        </li>
      ))}
    </ul>
  );
}

const WHY: Record<string, string> = { off: '', lost: 'Paused: eyes not tracked with confidence', manual: 'Paused: you moved the page', selecting: 'Paused: text selected', interacting: 'Paused: you are using a control', media: 'Paused: video playing', end: 'End of page', reading: 'Waiting while you read', settling: 'About to move', moving: 'Scrolling' };
const NOTE: Record<string, string> = { 'no-face': 'No face in view', 'eyes-closed': 'Eyes closed', 'turned-away': 'Head turned away', uncalibrated: 'Not calibrated', outside: 'Looking outside the screen' };

function Attention({ c, s }: P) {
  const run = s.gaze.phase === 'running', v = s.gazeView, ses = c.session, o = s.overlooked;
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  if (!run && !ses)
    return (
      <div className="stack">
        <p>Camera Mode estimates which parts of a page you looked at. Video is processed on this device and never stored or sent.</p>
        {s.gaze.error && <p className="note bad">{s.gaze.error}</p>}
        <div className="row wrap"><button className="btn main" onClick={() => c.camera(true)}>{s.gaze.calibration ? 'Start camera' : 'Set up Camera Mode'}</button>{s.gaze.calibration && <button className="btn" onClick={() => c.openApp('camera')}>Recalibrate</button>}</div>
      </div>
    );
  return (
    <div className="stack">
      {run && (
        <div className="stack tight">
          <div className="row" style={{ justifyContent: 'space-between' }}><span>{v?.note ? NOTE[v.note] : v && v.confidence >= s.settings!.gaze.minConfidence ? 'Tracking' : 'Uncertain'}</span><span className="hint num">Confidence {Math.round((v?.confidence || 0) * 100)}%</span></div>
          <div className={`bar ${(v?.confidence || 0) < s.settings!.gaze.minConfidence ? 'low' : ''}`}><i style={{ width: `${(v?.confidence || 0) * 100}%` }} /></div>
          <div className="row wrap" style={{ marginTop: 4 }}>
            <button className="btn small" aria-pressed={s.settings!.gaze.autoScroll} onClick={() => c.setAutoScroll(!s.settings!.gaze.autoScroll)}>Auto-scroll</button>
            <button className="btn small" aria-pressed={s.heat} onClick={() => c.setHeat(!s.heat)}>Heatmap</button>
            <button className="btn small" aria-pressed={s.follow} onClick={() => c.toggleFollow()}>Spider follows</button>
          </div>
          {s.settings!.gaze.autoScroll && v && <p className="hint">{WHY[v.scroll]}</p>}
        </div>
      )}
      {ses && (
        <>
          <div className="sect stack"><Stats s={ses} /><Quality s={ses} /></div>
          <div className="sect stack">
            <div className="row"><h3 className="grow">Sections to revisit</h3><button className="btn small" disabled={s.busy === 'overlooked'} onClick={() => c.reviewAttention()}>Review</button></div>
            {s.busy === 'overlooked' && <Dots label="Looking at those sections" />}
            {o && !o.items.length && <p className="hint">No section stands out, or tracking was too short or unreliable to tell.</p>}
            {o && o.items.length > 0 && <p className="hint">These received limited estimated attention. Webcam estimates are rough, so you may well have read them.</p>}
            {o?.items.map((b) => {
              const n = o.notes?.find((x) => x.blockId === b.id);
              return (
                <article key={b.id} className="stack tight">
                  <h3>{n?.heading || b.title.slice(0, 70)}</h3>
                  {n ? <><p>{n.explanation}</p>{n.whyItMatters && <p><b>Why it matters.</b> {n.whyItMatters}</p>}{n.concepts.length > 0 && <p className="hint">{n.concepts.join(', ')}</p>}<p className="faint">{n.by}</p></> : <p className="hint">{b.title}…</p>}
                  <div className="row wrap"><button className="btn small" onClick={() => c.goTo(b.id)}>Go to section</button>
                    <span className="hint">Clear to you?</span>{(['clear', 'partly', 'unclear'] as const).map((a) => <button key={a} className="btn small bare" aria-pressed={ses.comprehension.some((x) => x.blockId === b.id && x.answer === a)} onClick={() => c.answer(`Is “${b.title.slice(0, 60)}” clear?`, a, b.id)}>{{ clear: 'Yes', partly: 'Partly', unclear: 'No' }[a]}</button>)}</div>
                </article>
              );
            })}
          </div>
          <details className="sect"><summary style={{ cursor: 'pointer', fontWeight: 600 }}>Estimated time by passage</summary><div style={{ marginTop: 8 }}><Distribution s={ses} onPick={(id) => c.goTo(id)} /></div></details>
        </>
      )}
    </div>
  );
}
