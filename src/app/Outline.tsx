import React, { useEffect, useState } from 'react';
import { call } from '../core/rpc';
import type { PageSnapshot } from '../page/types';
import type { OutlineDocumentType, OutlineSectionItem, StructuredOutline, UploadedDocument } from '../types';
import { Dots, download, Prose, Seg, Switch, uid, useAction, useApi } from '../ui/bits';

const TYPES: [OutlineDocumentType, string][] = [['research_paper', 'Research paper'], ['essay', 'Essay'], ['assignment', 'Assignment'], ['presentation', 'Presentation'], ['project_plan', 'Project plan']];
const TEMPLATES: [string, OutlineDocumentType, string, string][] = [
  ['Argue a position', 'essay', 'Write an essay that takes a clear position on the main question this page raises.', 'Clear thesis. Evidence for each claim. A fair counterargument with a response.'],
  ['Review the evidence', 'research_paper', 'Evaluate the strength of the evidence behind the main claims of this page.', 'Separate findings from interpretation. Name limits of each source. State what remains open.'],
  ['Plan a project', 'project_plan', 'Turn the ideas on this page into a project plan.', 'Goals, constraints, milestones, risks and how success is measured.']
];
const ACTIONS = [['expand', 'Expand'], ['shorten', 'Shorten'], ['rewrite', 'Rewrite'], ['counterargument', 'Counterargument'], ['draft_section', 'Draft prose']] as const;
interface Draft { type: OutlineDocumentType; prompt: string; rubric: string; docs: UploadedDocument[]; usePage: boolean; useMemory: boolean; outline: StructuredOutline | null }
const KEY = 'spidar-outline';
const initial = (): Draft => { try { const d = JSON.parse(localStorage.getItem(KEY) || ''); if (d?.type) return d; } catch { /* first visit */ } return { type: 'essay', prompt: '', rubric: '', docs: [], usePage: true, useMemory: true, outline: null }; };
const pageText = (p: PageSnapshot | null) => p?.blocks.map((b) => b.text).filter(Boolean).join('\n') || '';

export const outlineMd = (o: StructuredOutline) => `# ${o.title}\n\n> ${o.thesisStatement}\n\n${o.argumentArchitecture}\n\n${o.sections.map((s) => `${'#'.repeat(s.level + 1)} ${s.heading}\n\n${s.coreArgument}\n\n${s.supportingEvidence.map((e) => `- ${e}`).join('\n')}\n\n${s.explanation}${s.counterargument ? `\n\nCounterargument: ${s.counterargument}` : ''}${s.sourceCitations.length ? `\n\nSources: ${s.sourceCitations.join('; ')}` : ''}${s.draftContent ? `\n\n${s.draftContent}` : ''}`).join('\n\n')}${o.fullDraft ? `\n\n---\n\n${o.fullDraft}` : ''}\n`;

export function Outline() {
  const [d, setD] = useState(initial), { data: page } = useApi('page.handed', null, ['handoff']), act = useAction(), [paste, setPaste] = useState(''), [edit, setEdit] = useState<string | null>(null), [say, setSay] = useState<Record<string, string>>({}), [done, setDone] = useState('');
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* full */ } }, [d]);
  const up = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p })), o = d.outline;
  const setO = (f: (o: StructuredOutline) => StructuredOutline) => setD((x) => (x.outline ? { ...x, outline: { ...f(x.outline), updatedAt: Date.now() } } : x));
  const sec = (id: string, p: Partial<OutlineSectionItem>) => setO((x) => ({ ...x, sections: x.sections.map((s) => (s.id === id ? { ...s, ...p } : s)) }));
  const addDoc = (title: string, content: string) => up({ docs: [...d.docs, { id: uid('doc'), title, content: content.slice(0, 60_000), docType: 'source', wordCount: content.split(/\s+/).length, addedAt: Date.now() } as UploadedDocument] });
  const text = d.usePage ? pageText(page) : '';
  const create = () => act.run('create', async () => up({ outline: await call('outline.create', { assignmentPrompt: d.prompt, rubricCriteria: d.rubric, documentType: d.type, webpageTitle: d.usePage ? page?.title || '' : '', webpageText: text, selectedText: d.usePage ? page?.selection : '', uploadedDocs: d.docs, useMemory: d.useMemory }) }));
  const move = (i: number, by: number) => setO((x) => { const s = [...x.sections]; const [m] = s.splice(i, 1); s.splice(i + by, 0, m); return { ...x, sections: s }; });
  return (
    <div className="page wide">
      <div><h1>Outline</h1><p className="sub">Plan written work from a page, your documents and your memory. Needs an AI model.</p></div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 28, alignItems: 'start' }}>
        <form className="stack" onSubmit={(e) => (e.preventDefault(), void create())}>
          <Seg label="Document type" value={d.type} onChange={(type) => up({ type })} options={TYPES} />
          <label><span className="label">Assignment or question</span><textarea className="field" rows={4} required value={d.prompt} onChange={(e) => up({ prompt: e.target.value })} /></label>
          <div className="row wrap"><span className="hint">Start from</span>{TEMPLATES.map(([n, type, prompt, rubric]) => <button key={n} type="button" className="btn small" onClick={() => up({ type, prompt, rubric })}>{n}</button>)}</div>
          <label><span className="label">Rubric or requirements</span><textarea className="field" rows={3} value={d.rubric} onChange={(e) => up({ rubric: e.target.value })} /></label>
          <Switch on={d.usePage} set={(usePage) => up({ usePage })} label={page ? `Use “${page.title.slice(0, 60)}”` : 'Use a page'} hint={page ? (page.selection ? 'Includes the text you selected.' : undefined) : 'On any page, choose “Use in outline” in SPIDAR to bring it here.'} />
          <Switch on={d.useMemory} set={(useMemory) => up({ useMemory })} label="Use related memory" />
          <div className="stack tight"><span className="label" style={{ margin: 0 }}>Documents</span>{d.docs.map((x) => <div key={x.id} className="row"><span className="grow cut">{x.title}</span><span className="faint num">{x.wordCount} words</span><button type="button" className="btn small bare" onClick={() => up({ docs: d.docs.filter((y) => y.id !== x.id) })}>Remove</button></div>)}
            <textarea className="field" rows={2} placeholder="Paste text" aria-label="Paste a document" value={paste} onChange={(e) => setPaste(e.target.value)} />
            <div className="row wrap"><button type="button" className="btn small" disabled={!paste.trim()} onClick={() => (addDoc(paste.trim().slice(0, 50), paste.trim()), setPaste(''))}>Add text</button><label className="btn small">Add file<input type="file" accept=".txt,.md,.csv,.json,.html,text/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) addDoc(f.name, await f.text()); }} /></label></div></div>
          {act.error && <p className="note bad" role="alert">{act.error}</p>}
          <div className="row"><button className="btn main" disabled={!!act.busy}>{o ? 'Create a new outline' : 'Create outline'}</button>{act.busy === 'create' && <Dots label="Planning" />}</div>
        </form>
        {o ? (
          <article className="stack">
            <div className="stack tight"><h2 style={{ fontSize: 21 }}>{o.title}</h2><p className="lead">{o.thesisStatement}</p><p className="hint">{o.argumentArchitecture}</p><p className="faint">{o.modelUsed}</p></div>
            <div className="row wrap"><button className="btn small" onClick={() => navigator.clipboard.writeText(outlineMd(o)).then(() => setDone('Copied'))}>{done || 'Copy'}</button><button className="btn small" onClick={() => download('outline.md', outlineMd(o))}>Download</button><button className="btn small" disabled={!!act.busy} onClick={() => act.run('draft', async () => { const r = await call('outline.draft', { outline: o, webpageText: text }); setO((x) => ({ ...x, fullDraft: r.fullDraft, modelUsed: r.modelUsed })); })}>{act.busy === 'draft' ? 'Writing' : 'Write full draft'}</button><button className="btn small bare" onClick={() => call('memory.add', { items: [{ text: o.thesisStatement, title: o.title, origin: 'ai', model: o.modelUsed, source: { url: page?.url || '', title: `Outline: ${o.title}`, at: Date.now() } }] }).then(() => setDone('Thesis saved'))}>Save thesis to memory</button></div>
            {o.assignmentAnalysis.keyRequirements.length > 0 && <details><summary className="hint" style={{ cursor: 'pointer' }}>What the assignment asks for</summary><Prose text={`${o.assignmentAnalysis.coreObjective}\n\n${[...o.assignmentAnalysis.keyRequirements, ...o.assignmentAnalysis.rubricPriorities].map((x) => `- ${x}`).join('\n')}\n\n${o.assignmentAnalysis.toneAndAudience}`} /></details>}
            <ol className="list">{o.sections.map((s, i) => (
              <li key={s.id} className="stack tight" style={{ paddingLeft: (s.level - 1) * 18 }}>
                {edit === s.id ? <div className="stack tight"><input className="field" aria-label="Heading" value={s.heading} onChange={(e) => sec(s.id, { heading: e.target.value })} /><textarea className="field" aria-label="Main point" rows={2} value={s.coreArgument} onChange={(e) => sec(s.id, { coreArgument: e.target.value })} /><textarea className="field" aria-label="Evidence, one per line" rows={3} value={s.supportingEvidence.join('\n')} onChange={(e) => sec(s.id, { supportingEvidence: e.target.value.split('\n') })} /><textarea className="field" aria-label="Explanation" rows={3} value={s.explanation} onChange={(e) => sec(s.id, { explanation: e.target.value })} /><textarea className="field" aria-label="Counterargument" rows={2} placeholder="Counterargument" value={s.counterargument || ''} onChange={(e) => sec(s.id, { counterargument: e.target.value })} /><textarea className="field" aria-label="Sources, one per line" placeholder="Sources" rows={2} value={s.sourceCitations.join('\n')} onChange={(e) => sec(s.id, { sourceCitations: e.target.value.split('\n') })} /></div>
                  : <><h3>{s.heading}</h3><p>{s.coreArgument}</p>{s.supportingEvidence.length > 0 && <Prose text={s.supportingEvidence.map((e) => `- ${e}`).join('\n')} />}{s.explanation && <p className="hint">{s.explanation}</p>}{s.counterargument && <p className="hint"><b>Counterargument.</b> {s.counterargument}</p>}{s.sourceCitations.length > 0 && <p className="faint">{s.sourceCitations.join('; ')}</p>}{s.draftContent && <details open><summary className="hint">Draft</summary><Prose text={s.draftContent} /></details>}</>}
                <div className="row wrap" style={{ gap: 4 }}><button className="btn small" onClick={() => setEdit(edit === s.id ? null : s.id)}>{edit === s.id ? 'Done' : 'Edit'}</button><button className="btn small bare" disabled={!i} onClick={() => move(i, -1)}>Up</button><button className="btn small bare" disabled={i === o.sections.length - 1} onClick={() => move(i, 1)}>Down</button><button className="btn small bare" disabled={s.level === 1} onClick={() => sec(s.id, { level: (s.level - 1) as any })}>Outdent</button><button className="btn small bare" disabled={s.level === 3} onClick={() => sec(s.id, { level: (s.level + 1) as any })}>Indent</button><button className="btn small bare" onClick={() => { const id = uid('sec'); setO((x) => { const a = [...x.sections]; a.splice(i + 1, 0, { id, heading: 'New section', level: s.level, coreArgument: '', supportingEvidence: [], explanation: '', sourceCitations: [] }); return { ...x, sections: a }; }); setEdit(id); }}>Add below</button><button className="btn small bare danger" onClick={() => setO((x) => ({ ...x, sections: x.sections.filter((y) => y.id !== s.id) }))}>Delete</button></div>
                {edit === s.id && <div className="stack tight"><input className="field" placeholder="Extra instruction for the model" aria-label="Instruction" value={say[s.id] || ''} onChange={(e) => setSay({ ...say, [s.id]: e.target.value })} /><div className="row wrap">{ACTIONS.map(([a, l]) => <button key={a} className="btn small" disabled={!!act.busy} onClick={() => act.run(s.id + a, async () => { const r = await call('outline.section', { outlineTitle: o.title, thesisStatement: o.thesisStatement, section: s, action: a, customInstruction: say[s.id], webpageText: text }); sec(s.id, r.section); })}>{act.busy === s.id + a ? 'Working' : l}</button>)}</div></div>}
              </li>
            ))}</ol>
            {o.fullDraft && <div className="box"><Prose text={o.fullDraft} /></div>}
          </article>
        ) : <p className="hint">Your outline appears here. It stays on this device.</p>}
      </div>
    </div>
  );
}
