/** The companion's interface. Renders controller state; holds no logic of its own. */
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ExplainLevel } from '../types';
import type { Suggestion } from '../core/api';
import { describeState } from '../spider/behavior';
import { Distribution, Quality, Stats } from '../ui/attention';
import { ago, Dots, Icon, Mark, Prose, Seg } from '../ui/bits';
import type { Companion, State, Tab } from './controller';
import { DeviceModels } from '../ui/setup';
import { ON_DEVICE } from '../ai/onDevice';
import { tidy } from '../page/keypoints';
import { drawMarks, drawPath, fixationsOf, HEAT_CSS, HeatLayer, MARKS, type HeatMode } from '../ui/heat';
import { dur } from '../ui/bits';

const LEVELS: [ExplainLevel, string][] = [['simple', 'Simple'], ['detailed', 'Detailed'], ['technical', 'Technical'], ['steps', 'Steps'], ['example', 'Example']];
const KINDS: Record<Suggestion['kind'], string> = { term: 'Term', connection: 'Connection', conflict: 'Possible conflict', concept: 'Key idea', question: 'Check yourself', complex: 'Dense passage', missing: 'Missing context', followup: 'Look into next' };
type P = { c: Companion; s: State };

export function View({ c }: { c: Companion }) {
  const s = useSyncExternalStore(c.subscribe, c.snapshot);
  if (!s.settings) return null;
  const cam = s.gaze.phase === 'running' || s.gaze.phase === 'starting';
  return (
    <>
      {s.heat !== 'off' && (c.drawn || s.heat === 'missed') && <Heat c={c} s={s} />}
      {s.menu && <Menu c={c} s={s} />}
      {s.selection && !s.menu && <SelectionBar c={c} s={s} />}
      {s.crawl && <Hud c={c} s={s} />}
      {s.scroll && !s.crawl && <Pace c={c} s={s} />}
      {s.nudge && !s.panel && <Nudge c={c} s={s} />}
      {cam && <div className="pop cam" role="status"><span>{s.gaze.phase === 'starting' ? 'Camera starting' : 'Camera on'}</span><button className="btn small" onClick={() => c.camera(false)}>Stop</button></div>}
      {s.panel && <Panel c={c} s={s} />}
      {s.heat !== 'off' && (c.drawn || s.heat === 'missed') && !(s.panel && s.tab === 'attention') && !s.crawl && !s.menu && <HeatKey c={c} s={s} />}
      {s.toast && <div className="pop toast" role="status">{s.toast}</div>}
    </>
  );
}

function Heat({ c, s }: P) {
  const ref = useRef<HTMLCanvasElement>(null);
  // The page may be another width than when it was read; keep spots over the same part of it.
  const fit = () => (c.state.shown && c.drawn?.heat.width ? document.documentElement.scrollWidth / c.drawn.heat.width : 1);
  const spots = s.heat === 'heat' || s.heat === 'path', lines = s.heat !== 'heat';
  useEffect(() => {
    if (!spots) return;
    const l = new HeatLayer(() => (c.drawn ? { s: c.drawn, fit: fit() } : null), c.open_);
    const t = setInterval(l.update, 500);
    return () => (clearInterval(t), l.destroy());
  }, [c, spots, s.shown]);
  useEffect(() => {
    if (!lines) return;
    let raf = 0;
    const draw = () => {
      raf = 0;
      const el = ref.current, ses = c.drawn;
      if (!el) return;
      const k = Math.min(2, devicePixelRatio || 1), w = Math.round(innerWidth * k), h = Math.round(innerHeight * k);
      if (el.width !== w || el.height !== h) (el.width = w), (el.height = h);
      if (c.state.heat === 'missed') return drawMarks(el, c.marks(), k);
      el.getContext('2d')!.setTransform(1, 0, 0, 1, 0, 0);
      el.getContext('2d')!.clearRect(0, 0, w, h);
      const z = fit();
      if (ses) drawPath(el, fixationsOf(ses), { x: scrollX / z, y: scrollY / z }, z, k);
    };
    const ask = () => (raf ||= requestAnimationFrame(draw));
    ask();
    const t = setInterval(ask, 400);
    addEventListener('scroll', ask, { passive: true });
    addEventListener('resize', ask);
    return () => (clearInterval(t), removeEventListener('scroll', ask), removeEventListener('resize', ask), cancelAnimationFrame(raf));
  }, [c, s.heat, s.shown]);
  return lines ? <canvas ref={ref} className="marks" aria-hidden="true" /> : null;
}

const HEAT_MODES: [HeatMode, string][] = [['off', 'Off'], ['missed', 'What I missed'], ['heat', 'Heatmap'], ['path', 'Path']];

/** What the colours mean, and how far to trust them. */
function Key({ c, s }: P) {
  if (s.heat === 'missed') return <div className="row hint key">{(['skipped', 'skimmed', 'read'] as const).map((m) => <span key={m} className="row"><i style={{ background: MARKS[m].colour, width: m === 'read' ? 3 : 5 }} />{MARKS[m].label}</span>)}</div>;
  const ses = c.drawn;
  if (!ses) return null;
  return (
    <div className="row hint key">
      <span>Briefly</span><span className="scale" style={{ background: HEAT_CSS }} /><span>Longest</span>
    </div>
  );
}
const trust = (c: P['c']) => {
  const ses = c.drawn;
  return !ses?.fixations?.length && !Object.keys(ses?.heat.bins || {}).length ? 'Nothing recorded yet' : ses!.rough ? 'Not calibrated: can be far off' : ses!.calibrationErrorPx ? `Typically off by ${ses!.calibrationErrorPx} px` : '';
};

/** One slim line at the bottom edge, so it does not sit on the text it is about. */
function HeatKey({ c, s }: P) {
  return (
    <div className="pop heatkey row" role="region" aria-label="Heatmap key">
      {s.shown && <span className="cut" style={{ fontWeight: 600 }}>Read {ago(s.shown.startedAt)}</span>}
      <Key c={c} s={s} />
      {s.heat !== 'missed' && <span className="hint cut">{trust(c)}</span>}
      <button className="btn bare small" onClick={() => c.setHeat('off')}>Hide</button>
    </div>
  );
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
    // The shadow tree is closed, so window listeners never see what inside it was pressed. Go by position.
    const over = (el: Element | null | undefined, e: PointerEvent) => {
      const r = el?.getBoundingClientRect();
      return Boolean(r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom);
    };
    const close = (e: PointerEvent) => !over(ref.current, e) && !over(c.actor?.hit, e) && c.toggleMenu(false);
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
      {go(s.scroll ? 'stop' : 'scroll', s.scroll ? 'Stop auto-scroll' : 'Auto-scroll', () => c.toggleScroll(), Boolean(s.scroll))}
      <hr />
      {go('spot', 'What did I miss?', () => (c.open('attention'), c.setHeat('missed')))}
      {go('cam', 'Attention', () => c.open('attention'))}
      {c.drawn && go('chart', s.heat === 'heat' || s.heat === 'path' ? 'Hide heatmap' : 'Show heatmap', () => c.setHeat(s.heat === 'heat' || s.heat === 'path' ? 'off' : 'heat'), s.heat === 'heat' || s.heat === 'path')}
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
        {!k.missed && <button className="btn small main" onClick={() => c.skipToSummary()}>Show summary</button>}
      </div>
    </div>
  );
}

const SCROLL = { moving: 'Following your eyes', rest: 'Following your eyes', hold: 'Waiting for you', away: 'You looked away', lost: 'Looking for your eyes', camera: 'Starting the camera' };

function Pace({ c, s }: P) {
  const k = s.scroll!, v = s.gazeView, wpm = s.settings!.gaze.paceWpm, set = (n: number) => void c.setPace(Math.max(60, Math.min(800, n)));
  const off = k.eyes && !['running', 'starting'].includes(s.gaze.phase), raw = k.eyes && s.gaze.phase === 'running' && !s.gaze.calibration;
  const title = k.paused ? 'Paused' : off ? 'The camera is off' : k.eyes ? SCROLL[k.why] : k.why === 'hold' ? 'Waiting for you' : 'Auto-scroll';
  const sub = !k.eyes ? `${wpm} words a minute` : off ? s.gaze.error || 'Allow it, or scroll without it' : raw ? 'Rough until you train it' : v?.span ? (v.span < 3 ? 'About at the marked word' : `Within about ${v.span} words`) : 'Finding your place';
  return (
    <div className="pop pace" style={s.heat === 'off' ? undefined : { bottom: 62 }} role="region" aria-label="Auto-scroll">
      <button className="btn small icon" aria-label={k.paused ? 'Continue' : 'Pause'} onClick={() => c.pauseScroll()}><Icon n={k.paused ? 'play' : 'pause'} /></button>
      <span className="grow stack" style={{ gap: 0, minWidth: 0 }}><b className="cut">{title}</b><span className="hint num cut">{sub}</span></span>
      {off && <button className="btn small" onClick={() => c.scrollBy(false)}>No camera</button>}
      {raw && <button className="btn small" onClick={() => c.openApp('camera')}>Train</button>}
      {!k.eyes && <><button className="btn small icon" aria-label="Slower" onClick={() => set(wpm - 20)}><Icon n="minus" /></button><button className="btn small icon" aria-label="Faster" onClick={() => set(wpm + 20)}><Icon n="plus" /></button><button className="btn small icon" aria-label="Use my eyes" onClick={() => c.scrollBy(true)}><Icon n="eye" /></button></>}
      <button className="btn small bare" onClick={() => c.toggleScroll(false)}>Stop</button>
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
  const r = s.summary, ch = s.change, quoted = r?.generatedBy === ON_DEVICE && !s.settings!.aiConfigured;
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
      {!r && s.busy === 'summary' && <Dots label={s.settings!.aiOnDevice ? 'Putting the page in simple words' : 'Writing the summary'} />}
      {!r && s.busy !== 'summary' && !s.crawl && (
        <div className="stack">
          <p className="hint">The spider walks through the page, marks key phrases and brings back a summary.</p>
          <div className="row wrap"><button className="btn main" onClick={() => c.read('page')}>Read this page</button><button className="btn" onClick={() => c.read('visible')}>Only what’s visible</button></div>
        </div>
      )}
      {r && (
        <>
          {quoted && <p className="note">These are the page’s own sentences. With an AI model, SPIDAR puts them in simple words instead.</p>}
          <p className="lead">{r.coreThesis}</p>
          <ul className="points keyed">{r.executiveBullets.map((b, i) => { const id = r.bulletBlocks?.[i]?.[0], where = r.bulletSections?.[i]; return <li key={i}><button type="button" disabled={!id} title={id ? 'Show in page' : undefined} onClick={() => id && c.goTo(id, r.bulletQuotes?.[i])}>{where && where !== r.bulletSections?.[i - 1] && <span className="kind">{where}</span>}{b}</button></li>; })}</ul>
          {r.pending ? <Dots label={`${r.pending} more ${r.pending === 1 ? 'point' : 'points'} to come`} /> : null}
          {quoted && <GetModel c={c} s={s} />}
          {r.keyInsights.length > 0 && <div className="sect stack tight"><h3>Worth noticing</h3><Prose text={r.keyInsights.map((k) => `- ${k}`).join('\n')} /></div>}
          {r.actionItems.length > 0 && <div className="sect stack tight"><h3>Questions it raises</h3><ul className="points">{r.actionItems.map((q, i) => <li key={i}><button type="button" onClick={() => c.ask(q)}>{q}</button></li>)}</ul></div>}
          {!r.pending && <p className="faint">{r.generatedBy}. {r.metrics.wordCount.toLocaleString()} words read.{!quoted && r.executiveBullets.some((b) => b.startsWith('“')) ? ' Points in quotation marks are the page’s own words, because the model’s version did not hold up.' : ''} Press a point to see it on the page.</p>}
          {!r.pending && <div className="row wrap"><button className="btn small" onClick={() => c.read('page')}>Read again</button><button className="btn small" onClick={() => c.saveNote(r.title, [r.coreThesis, ...r.executiveBullets.map((b) => `- ${b}`)].join('\n'))}>Save as note</button><button className="btn small" onClick={() => c.handoff('outline')}>Use in outline</button></div>}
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

const LEVEL_HINT: Record<ExplainLevel, string> = {
  simple: 'Everyday words, short sentences.', detailed: 'Everything it says and how the parts connect.', technical: 'The correct terms and what they mean.', steps: 'One thing after another.', example: 'A comparison from daily life.'
};
const clip = (t: string, n = 110) => (t.length <= n ? t : `${t.slice(0, n).replace(/\s+\S*$/, '').replace(/[,;:(]+$/, '')}…`);

function Explain({ c, s }: P) {
  const now = s.explaining, all = c.page.blocks.filter((b) => (['paragraph', 'list', 'quote', 'code'].includes(b.kind) && b.words > 12) || (b.kind === 'table' && b.words > 12 && b.words < 220) || (b.kind === 'image' && s.settings!.visionConfigured));
  const here = new Set(c.page.targets().map((t) => t.id)), near = all.filter((b) => here.has(b.id)), rest = all.filter((b) => !here.has(b.id));
  const item = (b: (typeof all)[0]) => <li key={b.id}><button type="button" onClick={() => c.explain(b.text || 'Image', b.id)}>{b.kind === 'image' ? `Image: ${clip(b.text) || 'no description'}` : b.kind === 'table' ? `Table: ${clip(b.text.replace(/ \| /g, ', ').replace(/\n/g, '; '))}` : clip(b.text)}</button></li>;
  const sections = new Map<string, typeof all>();
  for (const b of rest.slice(0, 200)) sections.set(b.section[b.section.length - 1] || '', [...(sections.get(b.section[b.section.length - 1] || '') || []), b]);
  return (
    <div className="stack">
      <div className="stack tight">
        <Seg label="Explanation level" value={s.level} options={LEVELS} onChange={(l) => c.setLevel(l)} />
        <p className="hint">{LEVEL_HINT[s.level]}</p>
      </div>
      {!now && !s.explanations.length && <div className="stack tight"><div><button className="btn main" onClick={() => c.explainOnScreen()}>Explain what’s on screen</button></div><p className="hint">You can also select text on the page, or pick a passage below.</p></div>}
      {now && (
        <article className="stack tight" aria-live="polite">
          <Quoted c={c} text={now.text} id={now.blockId} />
          {now.so ? <Prose text={now.so} /> : <Dots label="Working through it" />}
          <div><button className="btn small" onClick={c.stopExplaining}>Stop</button></div>
        </article>
      )}
      {s.explanations.map((e, i) => (
        <article key={e.chunkText + e.level} className="sect stack tight">
          <Quoted c={c} text={e.chunkText} id={e.blockId} />
          {e.naturalSummary && <p style={{ fontWeight: 500 }}>{e.naturalSummary}</p>}
          {!e.naturalSummary && i > 0 && <p>{clip(e.plainExplanation, 160)}</p>}
          {i === 0 && (
            <>
              <Prose text={e.plainExplanation} />
              {e.steps?.length ? <Prose text={e.steps.map((x, k) => `${k + 1}. ${x}`).join('\n')} /> : null}
              {e.whyItMatters && <p><b>Why it matters.</b> {e.whyItMatters}</p>}
              {e.terms?.length ? <dl className="stack tight">{e.terms.map((t) => <div key={t.term}><dt style={{ fontWeight: 600, display: 'inline' }}>{t.term}. </dt><dd style={{ display: 'inline' }}>{t.meaning}</dd></div>)}</dl> : null}
              {e.keyPhrases.length > 0 && <p className="hint">Key phrases: {e.keyPhrases.join(', ')}</p>}
              {e.caution && <p className="note warn">{e.caution}</p>}
            </>
          )}
          <p className="faint">{LEVELS.find(([l]) => l === e.level)?.[1]}. {e.generatedBy}{e.neuronId ? '. Saved to memory.' : ''}</p>
        </article>
      ))}
      {!s.settings!.aiConfigured && s.explanations.length > 0 && <GetModel c={c} s={s} />}
      {all.length > 0 && (
        <details className="sect" open={!s.explanations.length}>
          <summary className="hint" style={{ cursor: 'pointer' }}>Passages on this page</summary>
          <div className="stack tight" style={{ marginTop: 8 }}>
            {near.length > 0 && <><h3>On screen now</h3><ul className="points">{near.map(item)}</ul></>}
            {[...sections].map(([name, list]) => <React.Fragment key={list[0].id}><h3>{name || 'Introduction'}</h3><ul className="points">{list.map(item)}</ul></React.Fragment>)}
          </div>
        </details>
      )}
    </div>
  );
}

const Quoted = ({ c, text, id }: { c: P['c']; text: string; id?: string }) => <button type="button" className="linkrow hint cut" style={{ margin: '0 -10px', width: 'calc(100% + 20px)' }} disabled={!id} onClick={() => id && c.goTo(id)}>“{text}”</button>;

function Chat({ c, s }: P) {
  return (
    <div className="stack" aria-live="polite">
      {!s.chat.length && <p className="hint">{s.settings!.aiConfigured ? `Answers come from this page first, then your memory${s.settings!.aiOnDevice ? ', and are written on this computer. Nothing is sent out' : ''}.` : 'Ask anything about this page.'} Tell SPIDAR a fact, such as “Remember that Ana leads the audit”, and it keeps it.</p>}
      {s.chat.map((m) => m.role === 'user' ? <div key={m.id} className="msg user">{m.content}</div> : (
        <div key={m.id} className="stack tight">
          <Prose text={m.content} />
          {m.caution && <p className="note warn">{m.caution}</p>}
          {m.citedBlocks?.length ? <div className="row wrap">{m.citedBlocks.map((id, i) => [id, spot(c, id, i)]).filter(([, t], i, all) => all.findIndex((x) => x[1] === t) === i).slice(0, 5).map(([id, t]) => <button key={id} className="btn small" onClick={() => c.goTo(id)}>{t}</button>)}</div> : null}
          {m.webSources?.length ? <ul className="stack tight hint">{m.webSources.map((w) => <li key={w.url}><a href={w.url} target="_blank" rel="noreferrer noopener">{w.title}</a></li>)}</ul> : null}
          <p className="faint">{m.modelUsed}</p>
        </div>
      ))}
      {s.streaming !== null && (s.streaming ? <Prose text={s.streaming.replace(/\s*\[(?:b\d+|M\d+)[^\]]*\]?/g, '')} /> : <Dots label={s.settings!.aiOnDevice ? 'Reading the passages that matter. The first answer takes longest' : 'Thinking'} />)}
      {!s.settings!.aiConfigured && s.streaming === null && <GetModel c={c} s={s} />}
    </div>
  );
}

/** Names a passage by its section, so a link says where it leads. */
const spot = (c: P['c'], id: string, i: number) => {
  const b = c.page.get(id), t = b && (b.section[b.section.length - 1] || b.text);
  return t ? (t.length > 34 ? `${t.slice(0, 32).trimEnd()}…` : t) : `Passage ${i + 1}`;
};

/** Offers a free model. A question that is waiting gets answered as soon as it is ready. */
function GetModel({ c, s }: P) {
  const d = s.device, going = d?.models.some((m) => m.phase === 'downloading' || m.phase === 'checking');
  return (
    <section className="sect stack tight">
      <h3>{going ? 'Setting up your AI' : 'Get written answers, free'}</h3>
      <p className="hint">{going ? (s.waiting ? 'Your question is answered as soon as this finishes. You can keep reading.' : 'You can keep reading while this finishes.') : 'Download an open AI model once. It runs on this computer, needs no account or key, and nothing you read is sent anywhere.'}</p>
      {d ? <DeviceModels st={d} compact a={{ download: (id) => void c.download(id), cancel: (id) => void c.cancelDownload(id) }} /> : <Dots label="Checking this computer" />}
      {!going && <p className="hint">Prefer a cloud model? <button type="button" className="btn small bare" onClick={() => c.openApp('settings')}>Add your own key</button></p>}
    </section>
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

const NOTE: Record<string, [string, string]> = {
  'no-face': ['No face in view', 'Sit in front of the camera with some light on your face.'],
  'eyes-closed': ['Eyes not visible', 'Glasses glare, low light or looking far down can hide them.'],
  'turned-away': ['Head turned away', 'Tracking continues when you face the screen.'],
  outside: ['Looking off the screen', 'Tracking continues when you look back.'],
  'off-page': ['Looking outside this page', 'The browser’s toolbar and other windows do not count.'],
  unfocused: ['Paused: this window is not in front', 'Click the page to continue.']
};

const need = (ms: number) => (ms < 55_000 ? `${Math.max(5, Math.round(ms / 5000) * 5)} s` : `${Math.round(ms / 60_000)} min`);

/** What was passed too quickly to have been read. Counted from time on screen, so it needs no camera and no model. */
function Missed({ c, s }: P) {
  const m = s.missed, [all, setAll] = useState(false);
  if (!m) return null;
  const list = all ? m.sections : m.sections.slice(0, 5), good = m.passages === 0;
  return (
    <section className="stack">
      <div className="stack tight">
        <h3>What you may have missed</h3>
        {c.readingTotal < 8000 ? <p className="hint">Keep reading. SPIDAR compares how long each passage was on screen with how long it takes to read, and lists what went by too quickly.</p>
          : good ? <p className="hint">Nothing so far. You gave every passage you passed enough time{m.ahead ? `, and ${m.ahead} are still ahead` : ''}.</p>
          : <p>{m.passages === 1 ? 'One passage' : `${m.passages} passages`} in {m.sections.length === 1 ? 'one section' : `${m.sections.length} sections`} went by too quickly to read, about {need(m.needMs)} of text. The most important come first.</p>}
        {!good && c.readingTotal >= 8000 && <div className="row wrap"><button className="btn main" onClick={() => c.walkMissed()}><Icon n="walk" />Take me through it</button><button className="btn" aria-pressed={s.heat === 'missed'} onClick={() => c.setHeat(s.heat === 'missed' ? 'off' : 'missed')}>Mark it on the page</button></div>}
        {s.heat === 'missed' && <Key c={c} s={s} />}
      </div>
      {c.readingTotal >= 8000 && list.map((x) => (
        <article key={x.blockIds[0]} className="stack tight missed">
          <h3>{x.section}</h3>
          <button type="button" className="linkrow" onClick={() => c.goTo(x.blockId, x.quote)}>{clip(tidy(x.quote), 190)}</button>
          <p className="hint num">{x.shownMs < 500 ? 'Never on screen' : `On screen for ${dur(x.shownMs)}`}, takes about {need(x.needMs)} to read.</p>
          <div className="row wrap"><button className="btn small" onClick={() => c.goTo(x.blockId, x.quote)}>Show me</button><button className="btn small" onClick={() => { const b = c.page.get(x.blockId); if (b) void c.explain(b.text, b.id); }}>Explain</button><button className="btn small bare" onClick={() => (c.answer(`Is “${x.section}” clear?`, 'clear', x.blockId), c.dropMissed(x.blockIds))}>I know this</button></div>
        </article>
      ))}
      {c.readingTotal >= 8000 && m.sections.length > 5 && <div><button className="btn small bare" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${m.sections.length - 5} more`}</button></div>}
    </section>
  );
}

function Attention({ c, s }: P) {
  const run = s.gaze.phase === 'running', v = s.gazeView, ses = c.session, min = s.settings!.gaze.minConfidence;
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const silent = run && (!v || !v.at || Date.now() - v.at > 4000), note = v?.note && NOTE[v.note];
  const [title, help] = silent ? ['Waiting for the camera', 'Loading the face model takes a few seconds. If this stays, stop and start the camera.'] : note || ((v?.confidence || 0) < min ? ['Eyes hard to see', 'More light from the front helps. Sitting closer does too.'] : [v?.rough ? 'Tracking, rough' : 'Tracking', '']);
  return (
    <div className="stack">
      <Missed c={c} s={s} />
      {!run && !ses && (
        <section className="sect stack">
          <div className="stack tight"><h3>Where you looked</h3><p className="hint">Optional. The camera estimates where your eyes rest, for a heatmap and a sharper list above. Video is processed on this device and never stored or sent.</p></div>
          {s.gaze.error && <p className="note bad">{s.gaze.error}</p>}
          {s.gaze.phase === 'starting' ? <Dots label="Starting the camera" /> : <div className="row wrap"><button className="btn" onClick={() => c.camera(true)}>Start camera</button><button className="btn" onClick={() => c.openApp('camera')}>{s.gaze.calibration ? 'Recalibrate' : 'Calibrate first'}</button></div>}
          {!s.gaze.calibration && <p className="hint">It works right away but only roughly. Half a minute of calibration lets it tell paragraphs apart.</p>}
        </section>
      )}
      {run && (
        <div className="sect stack tight">
          <div className="row" style={{ justifyContent: 'space-between' }}><span role="status" style={{ fontWeight: 600 }}>{title}</span><span className="hint num">{silent ? '' : `Confidence ${Math.round((v?.confidence || 0) * 100)}%`}</span></div>
          <div className={`bar ${(v?.confidence || 0) < min ? 'low' : ''}`}><i style={{ width: `${(v?.confidence || 0) * 100}%` }} /></div>
          {help && <p className="hint">{help}</p>}
          {v && !v.rough && !silent && <div className="row wrap"><span className="hint">Off by about {v.errorPx} px. Each round of training and each click makes it sharper.</span><button className="btn small" onClick={() => c.openApp('camera')}>Train more, 30 seconds</button></div>}
          {v?.rough && !silent && <div className="note warn stack tight"><p>{v.measured ? `Not calibrated. Checked against your clicks, it is off by about ${v.errorPx} px.` : 'Not calibrated, so this is a guess from your head and eyes. It improves as you click around the page.'}</p><div><button className="btn small" onClick={() => c.openApp('camera')}>Calibrate, 30 seconds</button></div></div>}
          <div className="row wrap" style={{ marginTop: 4 }}>
            <button className="btn small" aria-pressed={Boolean(s.scroll)} onClick={() => c.toggleScroll()}>Auto-scroll</button>
            <button className="btn small" aria-pressed={s.follow} onClick={() => c.toggleFollow()}>Spider follows</button>
          </div>
          {v && !v.rough && !silent && <p className="hint">{v.span ? 'The marked words are its best estimate of where you are, and it is learning from them.' : 'Finding your place. Read a few lines and it narrows down to the words.'}</p>}
        </div>
      )}
      {ses && (
        <>
          <div className="sect stack tight"><h3>Show on the page</h3><Seg label="Heatmap" value={s.heat} options={HEAT_MODES} onChange={(m) => c.setHeat(m)} />{(s.heat === 'heat' || s.heat === 'path') && <><Key c={c} s={s} /><p className="hint">{trust(c)}</p></>}</div>
          <div className="sect stack"><Stats s={ses} read={s.missed?.readShare} /><Quality s={ses} /></div>
          <details className="sect"><summary style={{ cursor: 'pointer', fontWeight: 600 }}>Where your time went</summary><div style={{ marginTop: 8 }}><Distribution s={ses} time={(id) => c.readingTime(id)?.readMs || 0} onPick={(id) => c.goTo(id)} top={12} /></div></details>
        </>
      )}
    </div>
  );
}
