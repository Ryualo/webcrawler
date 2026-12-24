import { DEFAULT_POSITION } from 'chess.js'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { numbered, sanLine, sideIndex, turnOf } from '../analysis/chess'
import { CLASS_GLYPH, CLASS_LABEL, winPct } from '../analysis/judge'
import { addMove, editNode, fromPgn, mainline, newTree, pathTo, promote, removeNode, toPgn, treeFrom, type GameTree } from '../analysis/tree'
import { engine, resources } from '../app/resources'
import { database, uid, useApp } from '../app/store'
import { Board, type Arrow } from '../components/Board'
import { EvalGraph } from '../components/charts'
import { Icon } from '../components/icons'
import { Check, download, EvalBar, Head, Reasons, Seg, Verdict } from '../components/ui'
import { accuracy, reviewGame, type MoveReview } from '../coach/review'
import { loadBook, type OpeningBook } from '../engine/opening/book'
import { formatScore } from '../engine/protocol'
import type { Analysis as Result, Insight, Side } from '../engine/types'
import type { GameRecord } from '../player/records'

interface Doc { tree: GameTree; at: number }
interface Saved extends Doc { gameId: string | null; reviews: Record<string, MoveReview> }
const key = (fen: string, uci: string) => `${fen}|${uci}`
const byKey = (r: MoveReview[]) => Object.fromEntries(r.map((m) => [key(m.fen, m.uci), m]))

export function Analysis({ arg }: { arg: string }) {
  const { games, saveGame, requestReview, set, settings } = useApp()
  const [doc, setDoc] = useState<Doc>(() => ({ tree: newTree(), at: 0 }))
  const [past, setPast] = useState<Doc[]>([])
  const [future, setFuture] = useState<Doc[]>([])
  const [gameId, setGameId] = useState<string | null>(null)
  const [reviews, setReviews] = useState<Record<string, MoveReview>>({})
  const [side, setSide] = useState<Side>('w')
  const [on, setOn] = useState(true)
  const [multi, setMulti] = useState(3)
  const [res, setRes] = useState<Result | null>(null)
  const [insight, setInsight] = useState<Insight | null>(null)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<[number, number] | null>(null)
  const [book, setBook] = useState<OpeningBook | null>(null)
  const loaded = useRef(false)
  const reviewAbort = useRef<AbortController | null>(null)
  const { tree, at } = doc
  const node = tree.nodes[at]
  const path = useMemo(() => pathTo(tree, at), [tree, at])
  const line = useMemo(() => mainline(tree), [tree])

  useEffect(() => void loadBook().then(setBook, () => {}), [])

  const open = useCallback((d: Doc, id: string | null, r: Record<string, MoveReview>, view: Side = 'w') => {
    reviewAbort.current?.abort()
    setDoc(d)
    setPast([])
    setFuture([])
    setGameId(id)
    setReviews(r)
    setSide(view)
    setError('')
  }, [])

  // Load what the link asks for, otherwise the last analysis.
  useEffect(() => {
    let off = false
    void (async () => {
      loaded.current = false
      const g = games.find((x) => x.id === arg)
      if (g) {
        const t = fromRecord(g)
        open({ tree: t, at: 0 }, g.id, byKey(g.reviews ?? []), g.userSide)
      } else if (arg.startsWith('fen:')) {
        try {
          open({ tree: newTree(arg.slice(4)), at: 0 }, null, {}, turnOf(arg.slice(4)))
        } catch (e) {
          setError(String((e as Error).message))
        }
      } else {
        const s = (await database().get('kv', 'analysis')) as Saved | undefined
        if (!off && s?.tree?.nodes?.[s.at]) open({ tree: s.tree, at: s.at }, s.gameId, s.reviews ?? {})
      }
      if (!off) loaded.current = true
    })()
    return () => void (off = true)
    // Only when the link changes: later edits to the games must not reset the board.
  }, [arg, open])

  // A review finishing in the background appears without reloading.
  const stored = games.find((g) => g.id === gameId)?.reviews
  useEffect(() => {
    if (stored) setReviews((r) => ({ ...r, ...byKey(stored) }))
  }, [stored])

  useEffect(() => {
    if (!loaded.current) return
    const t = setTimeout(() => void database().put('kv', { tree, at, gameId, reviews } satisfies Saved, 'analysis'), 300)
    return () => clearTimeout(t)
  }, [tree, at, gameId, reviews])

  // Live engine on the shown position.
  const history = useMemo(() => ({ start: tree.nodes[tree.root].fen, moves: path.map((n) => n.uci) }), [tree, path])
  useEffect(() => {
    setRes(null)
    setInsight(null)
    if (!on || progress) return
    const c = new AbortController()
    let last = 0
    let timer = 0
    const show = (a: Result) => {
      clearTimeout(timer)
      const wait = 90 - (performance.now() - last)
      const put = () => {
        if (c.signal.aborted) return
        last = performance.now()
        setRes(a)
      }
      if (wait <= 0) put()
      else timer = window.setTimeout(put, wait)
    }
    const e = engine('analysis')
    e.insight(node.fen, c.signal).then((i) => !c.signal.aborted && setInsight(i), () => {})
    e.analyse(node.fen, { movetime: 30_000, multipv: multi, history, signal: c.signal, onUpdate: show })
      .catch((x) => !c.signal.aborted && setError(x instanceof Error ? x.message : String(x)))
    return () => {
      c.abort()
      clearTimeout(timer)
    }
    // `node.fen` and the path identify the position; the tree object changes on every comment.
  }, [node.fen, on, multi, progress === null, history.moves.join(' ')])
  useEffect(() => () => reviewAbort.current?.abort(), [])

  const change = (d: Doc) => {
    setPast((p) => [...p.slice(-99), doc])
    setFuture([])
    setDoc(d)
  }
  const move = (uci: string) => {
    const r = addMove(tree, at, uci)
    if (!r) return
    if (r.tree === tree) setDoc({ tree, at: r.id })
    else change({ tree: r.tree, at: r.id })
  }
  const goTo = (id: number) => setDoc((d) => ({ ...d, at: id }))
  const undo = () => {
    const p = past.at(-1)
    if (!p) return
    setFuture((f) => [doc, ...f])
    setPast(past.slice(0, -1))
    setDoc(p)
  }
  const redo = () => {
    const f = future[0]
    if (!f) return
    setPast((p) => [...p, doc])
    setFuture(future.slice(1))
    setDoc(f)
  }
  const nav = { prev: () => node.parent !== null && goTo(node.parent), next: () => node.children.length && goTo(node.children[0]), first: () => goTo(tree.root), last: () => goTo(mainline(tree, at).at(-1)?.id ?? at) }
  const keys = useRef({ nav, undo, redo })
  keys.current = { nav, undo, redo }
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, .board, svg')) return
      const k = keys.current
      if (e.key === 'ArrowLeft') k.nav.prev()
      else if (e.key === 'ArrowRight') k.nav.next()
      else if (e.key === 'Home') k.nav.first()
      else if (e.key === 'End') k.nav.last()
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') e.shiftKey ? k.redo() : k.undo()
      else return
      e.preventDefault()
    }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [])

  const review = async () => {
    const c = new AbortController()
    reviewAbort.current = c
    setProgress([0, line.length])
    setError('')
    try {
      const r = await reviewGame(engine('analysis'), tree.nodes[tree.root].fen, line.map((n) => n.uci), resources().review, { signal: c.signal, onProgress: (a, b) => setProgress([a, b]) })
      setReviews((o) => ({ ...o, ...byKey(r) }))
    } catch (e) {
      if (!c.signal.aborted) setError(e instanceof Error ? e.message : String(e))
    } finally {
      setProgress(null)
    }
  }
  const annotate = () => {
    let t = tree
    for (const n of line) {
      const r = reviews[key(tree.nodes[n.parent!].fen, n.uci)]
      if (!r || !CLASS_GLYPH[r.klass]) continue
      t = editNode(t, n.id, { glyph: CLASS_GLYPH[r.klass], comment: n.comment || `${r.reasons.map((x) => x.text).join(' ')} Better: ${r.bestLine.slice(0, 5).join(' ')}.` })
    }
    change({ tree: t, at })
  }
  const adopt = async (who: Side) => {
    const h = tree.headers
    const white = h.Result === '1-0' ? 1 : h.Result === '0-1' ? 0 : h.Result === '1/2-1/2' ? 0.5 : null
    const id = uid()
    const parsed = Date.parse((h.Date ?? '').replace(/\./g, '-'))
    await saveGame({
      id, date: Number.isFinite(parsed) ? parsed : Date.now(), mode: 'import', userSide: who, score: white === null ? null : ((who === 'w' ? white : 1 - white) as 0 | 0.5 | 1),
      reason: h.Termination ?? 'imported', start: tree.nodes[tree.root].fen, moves: line.map((n) => n.uci), pgn: toPgn(tree), finalFen: line.at(-1)!.fen,
      opening: (() => { const o = book?.identify(line.map((n) => n.fen)); return o ? { eco: o.eco, name: o.name } : null })(),
      opponent: { name: (who === 'w' ? h.Black : h.White) || 'Opponent', level: null, personality: null, adapted: false }, assisted: false, reviews: null, evals: line.map(() => 0), decisions: [],
    })
    setGameId(id)
    requestReview(id)
  }

  const turn = turnOf(node.fen)
  const white = (s: number) => (turn === 'w' ? s : -s)
  const top = res?.lines[0]
  const rev = node.parent !== null ? reviews[key(tree.nodes[node.parent].fen, node.uci)] : undefined
  const lineRev = line.map((n) => reviews[key(tree.nodes[n.parent!].fen, n.uci)])
  const complete = line.length > 0 && lineRev.filter(Boolean).length >= line.length - 1
  const values = complete ? [winPct(lineRev[0] ? (lineRev[0].side === 'w' ? lineRev[0].bestScore : -lineRev[0].bestScore) : 0), ...lineRev.map((r) => (r ? winPct(r.side === 'w' ? r.playedScore : -r.playedScore) : 50))] : null
  const mainIndex = at === tree.root ? 0 : line.findIndex((n) => n.id === at) + 1
  const evalScore = top ? white(top.score) : rev ? (rev.side === 'w' ? rev.playedScore : -rev.playedScore) : null
  const arrows: Arrow[] = on && res ? res.lines.slice(0, 3).map((l, i) => ({ from: l.uci.slice(0, 2), to: l.uci.slice(2, 4), tone: i ? 'alt' as const : 'best' as const })) : []
  const opening = useMemo(() => book?.identify([tree.nodes[tree.root].fen, ...path.map((n) => n.fen)]), [book, tree, path])
  const h = tree.headers

  return (
    <>
      <Head title="Analysis" actions={<Loader onLoad={(t) => open({ tree: t, at: 0 }, null, {})} tree={tree} fen={node.fen} />}>
        {named(h.White) && named(h.Black) ? `${h.White} against ${h.Black}${h.Result && h.Result !== '*' ? `, ${h.Result}` : ''}` : 'Every number here comes from Angel. Try variations freely; the original game is kept.'}
      </Head>
      <div className="play">
        <div className="boardbox">
          <div className="withbar">
            <EvalBar score={evalScore} side={side} />
            <Board fen={node.fen} side={side} movable="both" onMove={move} lastMove={node.uci || null} arrows={arrows}
              badge={node.glyph ? { sq: node.uci.slice(2, 4), glyph: node.glyph, tone: node.glyph === '??' ? 'blunder' : node.glyph === '?' ? 'mistake' : node.glyph === '?!' ? 'inaccuracy' : 'good' } : rev && CLASS_GLYPH[rev.klass] ? { sq: node.uci.slice(2, 4), glyph: CLASS_GLYPH[rev.klass], tone: rev.klass } : null} />
          </div>
          <div className="row between">
            <div className="row">
              {(['first', 'prev', 'next', 'last'] as const).map((k) => (
                <button key={k} className="btn icon" aria-label={{ first: 'Start', prev: 'Back', next: 'Forward', last: 'End' }[k]} disabled={k === 'first' || k === 'prev' ? node.parent === null : !node.children.length} onClick={() => nav[k]()}><Icon name={k} /></button>
              ))}
            </div>
            <div className="row">
              <button className="btn icon" aria-label="Undo change" disabled={!past.length} onClick={undo}><Icon name="undo" /></button>
              <button className="btn icon" aria-label="Redo change" disabled={!future.length} onClick={redo}><Icon name="redo" /></button>
              <button className="btn icon" aria-label="Flip board" onClick={() => setSide(side === 'w' ? 'b' : 'w')}><Icon name="flip" /></button>
            </div>
          </div>
          {values && <EvalGraph values={values} current={mainIndex} onPick={(i) => goTo(i === 0 ? tree.root : line[i - 1].id)}
            marks={lineRev.flatMap((r, i) => (r && CLASS_GLYPH[r.klass] ? [{ ply: i + 1, tone: r.klass, label: `${r.san}: ${CLASS_LABEL[r.klass]}` }] : []))} />}
          {complete && <p className="small muted">Accuracy: White {accuracy(lineRev.filter(Boolean), 'w')?.toFixed(0) ?? '–'}%, Black {accuracy(lineRev.filter(Boolean), 'b')?.toFixed(0) ?? '–'}%</p>}
        </div>
        <div className="side">
          {error && <div className="note error">{error}</div>}
          <div className="panel">
            <div className="row between">
              <Check checked={on} onChange={setOn}>Engine</Check>
              <Seg label="Number of lines" value={multi} onChange={setMulti} options={[[1, '1 line'], [3, '3'], [5, '5']]} />
            </div>
            {on && !progress && (top ? (
              <>
                <ol className="lines" style={{ marginTop: 10 }}>
                  {res!.lines.map((l) => (
                    <li key={l.uci}>
                      <span className="sc">{formatScore(white(l.score))}</span>
                      <button onClick={() => move(l.uci)} title="Play this move">{numbered(node.fen, sanLine(node.fen, l.pv, 12))}</button>
                    </li>
                  ))}
                </ol>
                <p className="small faint num" style={{ marginTop: 6 }}>Depth {res!.depth}, {(res!.nodes / 1000).toFixed(0)}k positions, {(res!.nps / 1000).toFixed(0)}k per second</p>
              </>
            ) : <p className="muted" style={{ marginTop: 10 }}>{insight?.legal === 0 ? (insight.check ? 'Checkmate.' : 'Stalemate.') : 'Calculating…'}</p>)}
          </div>
          {rev && (
            <div className="panel stack">
              <Verdict klass={rev.klass} san={rev.san} loss={rev.loss} />
              {rev.reasons.length > 0 && <Reasons reasons={rev.reasons} />}
              {rev.uci !== rev.bestUci && <p className="small muted">Best was {rev.bestSan}: {rev.bestLine.slice(0, 7).join(' ')}</p>}
            </div>
          )}
          <div className="panel">
            {opening && <p className="small muted" style={{ marginBottom: 8 }}>{opening.eco} {opening.name}</p>}
            {line.length ? <div className="moves treeview"><Branch tree={tree} from={tree.root} at={at} go={goTo} reviews={reviews} force /></div> : <p className="muted">Make a move on the board, or load a game.</p>}
            {node.parent !== null && (
              <div className="part stack" style={{ borderTop: '1px solid var(--line)', marginTop: 14, paddingTop: 14 }}>
                <Annotate key={at} node={node} save={(p) => change({ tree: editNode(tree, at, p), at })} />
                <div className="row">
                  <button className="btn" onClick={() => change({ tree: promote(tree, at), at })} disabled={path.every((n) => tree.nodes[n.parent!].children[0] === n.id)}>Make main line</button>
                  <button className="btn quiet" onClick={() => change({ tree: removeNode(tree, at), at: node.parent! })}>Delete from here</button>
                </div>
              </div>
            )}
          </div>
          {line.length > 1 && (
            <div className="panel stack">
              {progress ? (
                <>
                  <p>Reviewing move {Math.ceil(progress[0] / 2)} of {Math.ceil(progress[1] / 2)}</p>
                  <progress max={progress[1]} value={progress[0]} />
                  <div><button className="btn" onClick={() => reviewAbort.current?.abort()}>Cancel</button></div>
                </>
              ) : (
                <div className="row">
                  <button className="btn" onClick={() => void review()}>{complete ? 'Review again' : 'Review main line'}</button>
                  {complete && <button className="btn" onClick={annotate}>Write review into notes</button>}
                </div>
              )}
              {!gameId && !progress && (
                <div className="stack tight">
                  <p className="small muted">Was this your game? Add it so Angel can learn from it.</p>
                  <div className="row">
                    <button className="btn" onClick={() => void adopt('w')}>I played White</button>
                    <button className="btn" onClick={() => void adopt('b')}>I played Black</button>
                  </div>
                </div>
              )}
            </div>
          )}
          {insight && <Terms i={insight} />}
          {!settings.showLegal && <button className="link small" onClick={() => set({ showLegal: true })}>Show legal moves on the board</button>}
        </div>
      </div>
    </>
  )
}

const named = (s?: string) => !!s && s !== '?'
function fromRecord(g: GameRecord): GameTree {
  try {
    return fromPgn(g.pgn)
  } catch {
    return treeFrom(g.start, g.moves)
  }
}

function Branch({ tree, from, at, go, reviews, force }: { tree: GameTree; from: number; at: number; go: (id: number) => void; reviews: Record<string, MoveReview>; force: boolean }) {
  const out: ReactNode[] = []
  let cur = tree.nodes[from]
  let num = force
  const item = (id: number, withNum: boolean) => {
    const n = tree.nodes[id]
    const p = tree.nodes[n.parent!]
    const f = p.fen.split(' ')
    const k = reviews[key(p.fen, n.uci)]?.klass
    const g = n.glyph || (k ? CLASS_GLYPH[k] : '')
    return (
      <span key={id}>
        {(f[1] === 'w' || withNum) && <span className="faint">{f[5]}{f[1] === 'w' ? '.' : '…'} </span>}
        <button className="mv" aria-current={id === at ? 'true' : undefined} onClick={() => go(id)}>{n.san}{g && <span className={`glyph ${{ '?!': 'inaccuracy', '?': 'mistake', '??': 'blunder' }[g] ?? ''}`}>{g}</span>}</button>
        {n.comment && <span className="cmt">{n.comment}</span>}{' '}
      </span>
    )
  }
  while (cur.children.length) {
    const [first, ...alts] = cur.children
    out.push(item(first, num))
    num = !!tree.nodes[first].comment || alts.length > 0
    for (const a of alts) out.push(<span className="var" key={`v${a}`}>{item(a, true)}<Branch tree={tree} from={a} at={at} go={go} reviews={reviews} force={!!tree.nodes[a].comment} /></span>)
    cur = tree.nodes[first]
  }
  return <>{out}</>
}

function Annotate({ node, save }: { node: { comment: string; glyph: string }; save: (p: { comment?: string; glyph?: string }) => void }) {
  const [text, setText] = useState(node.comment)
  return (
    <>
      <div className="seg" role="group" aria-label="Annotation">
        {['!!', '!', '!?', '?!', '?', '??'].map((g) => <button key={g} aria-pressed={node.glyph === g} onClick={() => save({ glyph: node.glyph === g ? '' : g })}>{g}</button>)}
      </div>
      <div className="field">
        <label htmlFor="cmt">Note on this move</label>
        <textarea id="cmt" rows={2} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text !== node.comment && save({ comment: text })} />
      </div>
    </>
  )
}

const TERM: Record<string, string> = { material: 'Material', placement: 'Piece placement', mobility: 'Mobility', passed: 'Passed pawns', pawns: 'Pawn structure', king: 'King safety', threats: 'Threats', pieces: 'Piece coordination', space: 'Centre and space' }
function Terms({ i }: { i: Insight }) {
  const names = ['White', 'Black']
  const facts = [
    ...[0, 1].flatMap((c) => (i.passed[c].length ? [`${names[c]} has ${i.passed[c].length > 1 ? 'passed pawns' : 'a passed pawn'} on ${i.passed[c].join(', ')}`] : [])),
    ...[0, 1].flatMap((c) => (i.outposts[c].length ? [`${names[c]} holds an outpost on ${i.outposts[c].join(', ')}`] : [])),
    ...i.pins.filter((p) => p.absolute).map((p) => `The piece on ${p.sq} is pinned to its king`),
    ...i.hanging.filter((x) => x.color !== sideIndex(turnOf(i.fen))).map((x) => `${names[x.color]}'s piece on ${x.sq} can be taken`),
  ]
  return (
    <details className="panel">
      <summary>What the static evaluation sees</summary>
      <dl className="kv">
        {Object.entries(i.groups).map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{TERM[k]}</dt><dd>{formatScore(v)}</dd></div>)}
        <dt>Total</dt><dd><b>{formatScore(i.eval)}</b></dd>
      </dl>
      {facts.length > 0 && <ul className="small muted" style={{ marginTop: 10 }}>{facts.map((f) => <li key={f}>{f}</li>)}</ul>}
      <p className="small faint" style={{ marginTop: 10 }}>In pawns from White's view, before any calculation. The lines above are the engine's real judgement.</p>
    </details>
  )
}

function Loader({ onLoad, tree, fen }: { onLoad: (t: GameTree) => void; tree: GameTree; fen: string }) {
  const [mode, setMode] = useState<'import' | 'export' | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (mode) box.current?.showModal()
    else box.current?.close()
  }, [mode])
  const load = (t = text) => {
    try {
      const s = t.trim()
      const isFen = /^[1-8pnbrqkPNBRQK]+(\/[1-8pnbrqkPNBRQK]+){7}(\s|$)/.test(s)
      onLoad(isFen ? newTree(s.split(/\s+/).length === 1 ? `${s} w - - 0 1` : s) : fromPgn(s))
      setMode(null)
      setText('')
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  const copy = async (what: string, v: string) => {
    try {
      await navigator.clipboard.writeText(v)
      setCopied(`${what} copied`)
    } catch {
      setCopied('Copying is blocked here; select the text instead')
    }
  }
  const pgn = mode === 'export' ? toPgn(tree) : ''
  return (
    <>
      <button className="btn" onClick={() => onLoad(newTree(DEFAULT_POSITION))}>New board</button>
      <button className="btn" onClick={() => setMode('import')}>Import</button>
      <button className="btn" onClick={() => { setCopied(''); setMode('export') }}>Export</button>
      <dialog ref={box} className="dialog" onClose={() => setMode(null)} aria-label={mode === 'import' ? 'Import' : 'Export'}>
        {mode === 'import' ? (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); load() }}>
            <h2>Import a game or position</h2>
            <div className="field"><label htmlFor="imp">PGN or FEN</label><textarea id="imp" rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder="1. e4 e5 2. Nf3 …" /></div>
            <div className="field"><label htmlFor="pgnfile">Or choose a PGN file</label><input id="pgnfile" type="file" accept=".pgn,.txt" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { const t = await f.text(); setText(t); load(t) } }} /></div>
            {error && <div className="note error" role="alert">{error}</div>}
            <div className="row"><button className="btn primary" disabled={!text.trim()}>Import</button><button type="button" className="btn quiet" onClick={() => setMode(null)}>Cancel</button></div>
          </form>
        ) : mode === 'export' ? (
          <div className="stack">
            <h2>Export</h2>
            <div className="field"><label htmlFor="exfen">FEN of this position</label><input id="exfen" type="text" readOnly value={fen} onFocus={(e) => e.target.select()} /></div>
            <div className="field"><label htmlFor="expgn">PGN with variations and notes</label><textarea id="expgn" rows={9} readOnly value={pgn} onFocus={(e) => e.target.select()} /></div>
            <div className="row">
              <button className="btn" onClick={() => void copy('FEN', fen)}>Copy FEN</button>
              <button className="btn" onClick={() => void copy('PGN', pgn)}>Copy PGN</button>
              <button className="btn" onClick={() => download('angel-analysis.pgn', pgn, 'application/x-chess-pgn')}>Download PGN</button>
              <button className="btn quiet" onClick={() => setMode(null)}>Close</button>
            </div>
            {copied && <p className="small muted" role="status">{copied}</p>}
          </div>
        ) : null}
      </dialog>
    </>
  )
}
