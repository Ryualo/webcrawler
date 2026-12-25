import { useEffect, useMemo, useState } from 'react'
import { fenAfter, positions, sanLine, turnOf } from '../analysis/chess'
import { go } from '../app/router'
import { engine } from '../app/resources'
import { uid, useApp } from '../app/store'
import { Board, type Arrow } from '../components/Board'
import { Icon } from '../components/icons'
import { Head, Seg } from '../components/ui'
import { epd, family, loadBook, START_FEN, type OpeningBook } from '../engine/opening/book'
import { formatScore } from '../engine/protocol'
import type { Analysis, Side } from '../engine/types'
import type { RepertoireLine } from '../persistence/db'
import { MIN } from '../player/profile'

export function Openings() {
  const [drill, setDrill] = useState<RepertoireLine | null>(null)
  return drill ? <Drill key={drill.id} line={drill} close={() => setDrill(null)} /> : <Explorer onDrill={setDrill} />
}

/** Plays a saved line from memory: the user finds their own moves, the other side answers. */
function Drill({ line, close }: { line: RepertoireLine; close: () => void }) {
  const [step, setStep] = useState(0)
  const [missed, setMissed] = useState<number[]>([])
  const [show, setShow] = useState(false)
  const fens = useMemo(() => positions(START_FEN, line.moves), [line])
  const sans = useMemo(() => sanLine(START_FEN, line.moves), [line])
  const done = step >= line.moves.length
  const mine = !done && turnOf(fens[step]) === line.side
  const own = line.moves.filter((_, i) => turnOf(fens[i]) === line.side).length
  useEffect(() => {
    if (done || mine) return
    const t = setTimeout(() => setStep(step + 1), step ? 450 : 250)
    return () => clearTimeout(t)
  }, [step, done, mine])
  const miss = () => {
    setMissed((m) => (m.includes(step) ? m : [...m, step]))
    setShow(true)
  }
  const next = line.moves[step]
  return (
    <>
      <Head title="Openings" actions={<button className="btn" onClick={close}>Back to the explorer</button>}>Play your line from memory.</Head>
      <div className="play">
        <div className="boardbox">
          <Board fen={fens[step]} side={line.side} movable={mine ? line.side : null} lastMove={line.moves[step - 1] ?? null}
            onMove={(m) => { if (m === next) { setShow(false); setStep(step + 1) } else miss() }}
            arrows={mine && show ? [{ from: next.slice(0, 2), to: next.slice(2, 4) }] : []} />
        </div>
        <div className="side">
          <div className="panel stack" aria-live="polite">
            <h2>{line.name}</h2>
            <p className="muted num">{sans.slice(0, step).map((s, i) => (i % 2 ? s : `${i / 2 + 1}. ${s}`)).join(' ') || 'From the start position.'}</p>
            {done ? <p><b className="t-best">Line complete.</b> {missed.length ? `You missed ${missed.length} of ${own} moves.` : `All ${own} moves from memory.`}</p>
              : show ? <p><b className="t-mistake">Your line continues {sans[step]}.</b> Play it to go on.</p>
              : <p>{mine ? 'Your move.' : 'The other side replies.'}</p>}
            <div className="row">
              {done && <button className="btn primary" onClick={() => { setStep(0); setMissed([]); setShow(false) }}>Practise again</button>}
              {mine && !show && <button className="btn" onClick={miss}>Show the move</button>}
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

function Explorer({ onDrill }: { onDrill: (l: RepertoireLine) => void }) {
  const { games, profile, repertoire, saveLine, deleteLine } = useApp()
  const [book, setBook] = useState<OpeningBook | null>(null)
  const [failed, setFailed] = useState('')
  const [moves, setMoves] = useState<string[]>([])
  const [side, setSide] = useState<Side>('w')
  const [query, setQuery] = useState('')
  const [scores, setScores] = useState<Analysis | null>(null)
  useEffect(() => void loadBook().then(setBook, (e) => setFailed(String(e))), [])

  const fens = useMemo(() => positions(START_FEN, moves), [moves])
  const fen = fens.at(-1)!
  const turn = turnOf(fen)
  const name = book?.identify(fens.slice(1))
  const cont = useMemo(() => book?.continuations(moves) ?? [], [book, moves])

  // The user's own games through this exact position, whatever the move order.
  const own = useMemo(() => {
    const key = epd(fen)
    const m = new Map<string, { n: number; score: number; decided: number }>()
    let n = 0
    for (const g of games) {
      if (g.start !== START_FEN || g.userSide !== side) continue
      const p = positions(g.start, g.moves.slice(0, 30))
      const i = p.findIndex((f) => epd(f) === key)
      if (i < 0) continue
      n++
      const mv = g.moves[i]
      if (!mv) continue
      const s = m.get(mv) ?? { n: 0, score: 0, decided: 0 }
      s.n++
      if (g.score !== null) {
        s.decided++
        s.score += g.score
      }
      m.set(mv, s)
    }
    return { n, by: m }
  }, [games, fen, side])

  useEffect(() => {
    setScores(null)
    const c = new AbortController()
    const t = setTimeout(() => {
      engine('analysis').analyse(fen, { nodes: 250_000, multipv: 8, signal: c.signal }).then((a) => !c.signal.aborted && setScores(a), () => {})
    }, 250)
    return () => {
      clearTimeout(t)
      c.abort()
    }
  }, [fen])

  const rows = useMemo(() => {
    const all = new Set([...cont.map((c) => c.uci), ...own.by.keys()])
    return [...all].map((uci) => {
      const c = cont.find((x) => x.uci === uci)
      const l = scores?.lines.find((x) => x.uci === uci)
      const after = fenAfter(fen, [uci])
      return { uci, san: sanLine(fen, [uci])[0], name: book?.nameOf(after)?.name ?? '', lines: c?.lines ?? 0, own: own.by.get(uci), score: l ? (turn === 'w' ? l.score : -l.score) : null }
    }).sort((a, b) => (b.own?.n ?? 0) - (a.own?.n ?? 0) || b.lines - a.lines)
  }, [cont, own, scores, book, fen, turn])
  const best = scores?.lines[0]
  const found = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (q.length < 2 || !book) return []
    const words = q.split(/\s+/)
    return book.rows.filter(([eco, n]) => words.every((w) => `${eco} ${n}`.toLowerCase().includes(w))).sort((a, b) => a[2].length - b[2].length).slice(0, 12)
  }, [query, book])
  const arrows: Arrow[] = best ? [{ from: best.uci.slice(0, 2), to: best.uci.slice(2, 4) }] : []
  const stats = profile.openings.filter((o) => o.side === side)
  const mistakes = profile.repeated
  const lines = repertoire.filter((l) => l.side === side)
  const saved = lines.some((l) => l.moves.join(' ') === moves.join(' '))

  return (
    <>
      <Head title="Openings" actions={<Seg label="Repertoire side" value={side} onChange={setSide} options={[['w', 'As White'], ['b', 'As Black']]} />}>
        Names and moves come from the public-domain Lichess opening tables. Results are only ever your own, and evaluations are Angel's.
      </Head>
      {failed && <div className="note error">The opening reference could not be loaded: {failed}</div>}
      <div className="play">
        <div className="boardbox">
          <Board fen={fen} side={side} movable="both" onMove={(m) => setMoves([...moves, m])} lastMove={moves.at(-1) ?? null} arrows={arrows} />
          <div className="row between">
            <div className="row">
              <button className="btn icon" aria-label="Start position" disabled={!moves.length} onClick={() => setMoves([])}><Icon name="first" /></button>
              <button className="btn icon" aria-label="Back one move" disabled={!moves.length} onClick={() => setMoves(moves.slice(0, -1))}><Icon name="prev" /></button>
            </div>
            <div className="row">
              <button className="btn" disabled={!moves.length || saved} onClick={() => void saveLine({ id: uid(), side, name: name?.name ?? 'Unnamed line', moves, date: Date.now() })}>{saved ? 'In your repertoire' : 'Add to repertoire'}</button>
              <button className="btn" onClick={() => go('analysis', `fen:${fen}`)}>Analyse</button>
            </div>
          </div>
        </div>
        <div className="side">
          <div className="panel stack">
            <div>
              <h2>{name ? name.name : moves.length ? 'Outside the named lines' : 'Start position'}</h2>
              <p className="muted num">{name && `${name.eco}. `}{sanLine(START_FEN, moves).map((s, i) => (i % 2 ? s : `${i / 2 + 1}. ${s}`)).join(' ') || 'Play a move or pick one below.'}</p>
              {own.n > 0 && <p className="small muted">You reached this position in {own.n} {own.n === 1 ? 'game' : 'games'} as {side === 'w' ? 'White' : 'Black'}.</p>}
            </div>
            {rows.length ? (
              <div className="table-wrap" style={{ maxHeight: 380 }}>
                <table>
                  <thead><tr><th>Move</th><th className="r">Angel</th><th className="r">Named lines</th><th className="r">Your games</th><th className="r">Your score</th></tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.uci}>
                        <td><button className="link" onClick={() => setMoves([...moves, r.uci])}>{r.san}</button>{r.name && <span className="faint small"> {r.name.split(': ').at(-1)}</span>}</td>
                        <td className="r">{r.score === null ? '' : formatScore(r.score)}</td>
                        <td className="r">{r.lines || ''}</td>
                        <td className="r">{r.own?.n ?? ''}</td>
                        <td className="r">{r.own?.decided ? `${Math.round((100 * r.own.score) / r.own.decided)}%` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="muted">{book ? 'No reference line continues from here.' : 'Loading the opening reference…'}</p>}
          </div>
          <div className="panel stack">
            <div className="field">
              <label htmlFor="find">Find an opening</label>
              <input id="find" type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Najdorf, C65, Queen's Gambit" />
            </div>
            {query.trim().length >= 2 && (found.length ? (
              <ul className="list">
                {found.map(([eco, n, m]) => <li key={m}><button className="link" onClick={() => { setMoves(m.split(' ')); setQuery('') }}>{n}</button> <span className="faint small">{eco}</span></li>)}
              </ul>
            ) : <p className="muted">No opening by that name.</p>)}
          </div>
        </div>
      </div>
      <div className="cols" style={{ marginTop: 28 }}>
        <div className="panel">
          <h2 style={{ marginBottom: 12 }}>Your repertoire as {side === 'w' ? 'White' : 'Black'}</h2>
          {lines.length ? (
            <ul className="list">
              {lines.map((l) => (
                <li key={l.id} className="item">
                  <div><button className="link" onClick={() => setMoves(l.moves)}>{l.name}</button><p className="small muted">{sanLine(START_FEN, l.moves).join(' ')}</p></div>
                  <div className="row">
                    <button className="btn" onClick={() => onDrill(l)}>Practise</button>
                    <button className="btn quiet" onClick={() => void deleteLine(l.id)}>Remove</button>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="muted">Play the moves you want to remember on the board and add them here.</p>}
        </div>
        <div className="panel">
          <h2 style={{ marginBottom: 12 }}>Your results by opening</h2>
          {stats.length ? (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Opening</th><th className="r">Games</th><th className="r">Score</th><th className="r">Accuracy</th></tr></thead>
                <tbody>
                  {stats.map((o) => (
                    <tr key={o.key}>
                      <td>{o.name}</td><td className="r">{o.games}</td><td className="r">{o.score === null ? '' : `${Math.round(100 * o.score)}%`}</td>
                      <td className="r">{o.accuracy.reliable ? `${o.accuracy.value.toFixed(0)}%` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {stats.some((o) => o.games < MIN.opening) && <p className="small faint" style={{ marginTop: 8 }}>With fewer than {MIN.opening} games a score says little.</p>}
            </div>
          ) : <p className="muted">Your finished games as {side === 'w' ? 'White' : 'Black'} appear here.</p>}
        </div>
        <div className="panel">
          <h2 style={{ marginBottom: 12 }}>Repeated opening mistakes</h2>
          {mistakes.length ? (
            <ul className="list">
              {mistakes.slice(0, 6).map((m) => (
                <li key={m.fen + m.uci}>
                  <p>You played <b>{m.san}</b> {m.count} times; Angel recommends <b>{m.bestSan}</b>.</p>
                  <p className="small muted">{family(m.opening)}, costs {m.loss.toFixed(0)}% win chance. <button className="link" onClick={() => go('analysis', `fen:${m.fen}`)}>Look at the position</button></p>
                </li>
              ))}
            </ul>
          ) : <p className="muted">A mistake is listed once you make it in the same position twice.</p>}
        </div>
      </div>
    </>
  )
}
