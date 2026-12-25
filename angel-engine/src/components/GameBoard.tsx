/** The board of a running game, with browsing through earlier positions. */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { positions, sanLine } from '../analysis/chess'
import type { SessionStore } from '../app/session'
import { viewSide } from '../app/session'
import { CLASS_GLYPH } from '../analysis/judge'
import type { Side } from '../engine/types'
import { Board, type Arrow } from './Board'
import { Icon } from './icons'
import { Captured, EvalBar } from './ui'

export function useGameView(s: SessionStore) {
  const moves = s.moves ?? []
  const start = s.start!
  const fens = useMemo(() => positions(start, moves), [start, moves])
  const sans = useMemo(() => sanLine(start, moves, 999), [start, moves])
  const [at, setAt] = useState(moves.length)
  useEffect(() => setAt(moves.length), [moves.length])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, .board, svg')) return
      if (e.key === 'ArrowLeft') setAt((v) => Math.max(0, v - 1))
      if (e.key === 'ArrowRight') setAt((v) => Math.min(moves.length, v + 1))
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [moves.length])
  const n = Math.min(at, moves.length)
  return { fens, sans, at: n, setAt, live: n === moves.length, fen: fens[n] ?? fens.at(-1)! }
}

export function GameBoard({ s, view, evalScore, arrows, marks, children }: {
  s: SessionStore; view: ReturnType<typeof useGameView>; evalScore?: number | null; arrows?: Arrow[]; marks?: string[]; children?: ReactNode
}) {
  const [flipped, setFlipped] = useState(false)
  const side: Side = viewSide(s, flipped)
  const { fen, at, setAt, live, fens } = view
  const r = at > 0 ? s.reviews?.[at - 1] : undefined
  const free = live && !s.over && !s.thinking && !s.judging && !s.paused
  const me = s.userSide!
  const angel = (
    <div className="player">
      <b>{s.thinking && <span className="pulse" />}Angel <span className="muted small">{s.thinking ? (s.depth ? `thinking, depth ${s.depth}` : 'thinking') : `level ${s.settings!.level}`}</span></b>
      <Captured fen={fen} side={me === 'w' ? 'b' : 'w'} />
    </div>
  )
  const you = <div className="player"><b>You</b><Captured fen={fen} side={me} /></div>
  const board = (
    <Board
      fen={fen} side={side} movable={free ? me : null} onMove={s.move} lastMove={at > 0 ? s.moves![at - 1] : null} arrows={arrows} marks={marks}
      badge={r && CLASS_GLYPH[r.klass] ? { sq: r.uci.slice(2, 4), glyph: CLASS_GLYPH[r.klass], tone: r.klass } : null}
    />
  )
  return (
    <div className="boardbox">
      {side === me ? angel : you}
      {evalScore !== undefined ? <div className="withbar"><EvalBar score={evalScore} side={side} />{board}</div> : board}
      {side === me ? you : angel}
      <div className="row between">
        <div className="row">
          <button className="btn icon" aria-label="First position" disabled={at === 0} onClick={() => setAt(0)}><Icon name="first" /></button>
          <button className="btn icon" aria-label="Previous move" disabled={at === 0} onClick={() => setAt(at - 1)}><Icon name="prev" /></button>
          <button className="btn icon" aria-label="Next move" disabled={live} onClick={() => setAt(at + 1)}><Icon name="next" /></button>
          <button className="btn icon" aria-label="Current position" disabled={live} onClick={() => setAt(fens.length - 1)}><Icon name="last" /></button>
        </div>
        <button className="btn icon" aria-label="Flip board" onClick={() => setFlipped(!flipped)}><Icon name="flip" /></button>
      </div>
      {children}
    </div>
  )
}
