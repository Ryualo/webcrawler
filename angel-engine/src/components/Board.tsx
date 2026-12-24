/** Interactive chessboard: click, drag, or keyboard. Rules display comes from chess.js. */
import { Chess } from 'chess.js'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { PIECE_NAME } from '../analysis/chess'
import { useApp } from '../app/store'
import type { Side } from '../engine/types'
import { Piece } from './pieces'

export interface Arrow { from: string; to: string; tone?: 'best' | 'alt' | 'threat' }
export interface BoardProps {
  fen: string
  side?: Side
  /** Whose pieces the user may move. */
  movable?: Side | 'both' | null
  onMove?: (uci: string) => void
  lastMove?: string | null
  arrows?: Arrow[]
  marks?: string[]
  badge?: { sq: string; glyph: string; tone: string } | null
  /** Click handler for square-picking exercises; replaces moving. */
  label?: string
}

const FILES = 'abcdefgh'
const ALL = Array.from({ length: 64 }, (_, i) => FILES[i % 8] + (8 - Math.floor(i / 8)))
interface Placed { key: number; code: string; sq: string }

/** Keeps piece identities between positions so that moves animate instead of blinking. */
function usePlaced(fen: string): Placed[] {
  const prev = useRef<{ fen: string; list: Placed[]; next: number }>({ fen: '', list: [], next: 1 })
  return useMemo(() => {
    const p = prev.current
    if (p.fen === fen) return p.list
    const want: { code: string; sq: string }[] = []
    fen.split(' ')[0].split('/').forEach((row, r) => {
      let f = 0
      for (const ch of row) {
        if (/\d/.test(ch)) f += Number(ch)
        else want.push({ code: ch, sq: FILES[f++] + (8 - r) })
      }
    })
    const pool = new Map(p.list.map((x) => [x.sq, x]))
    const out: (Placed | null)[] = want.map((w) => {
      const same = pool.get(w.sq)
      if (same?.code !== w.code) return null
      pool.delete(w.sq)
      return same
    })
    let next = p.next
    const list = out.map((o, i) => {
      if (o) return o
      const w = want[i]
      const from = [...pool.values()].find((x) => x.code === w.code) ?? [...pool.values()].find((x) => x.code.toLowerCase() === 'p' && (x.code === 'p') === (w.code === w.code.toLowerCase()) && /[18]/.test(w.sq[1]))
      if (from) pool.delete(from.sq)
      return { key: from?.key ?? next++, code: w.code, sq: w.sq }
    })
    // Stable DOM order, otherwise React would move nodes and cancel the transitions.
    list.sort((a, b) => a.key - b.key)
    prev.current = { fen, list, next }
    return list
  }, [fen])
}

export function Board({ fen, side = 'w', movable = null, onMove, lastMove, arrows = [], marks = [], badge, label = 'Chessboard' }: BoardProps) {
  const { board: theme, showLegal, coordinates, animate } = useApp((s) => s.settings)
  const root = useRef<HTMLDivElement>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [drag, setDrag] = useState<{ sq: string; x: number; y: number; moved: boolean; reselect: boolean } | null>(null)
  const [promo, setPromo] = useState<{ from: string; to: string } | null>(null)
  const [focus, setFocus] = useState('e2')
  const pieces = usePlaced(fen)
  const game = useMemo(() => new Chess(fen), [fen])
  const turn = game.turn() as Side
  const canMove = !!onMove && (movable === 'both' || movable === turn)
  const targets = useMemo(() => (sel && canMove ? game.moves({ square: sel as 'a1', verbose: true }) : []), [sel, game, canMove])
  const checked = game.inCheck() ? pieces.find((p) => p.code === (turn === 'w' ? 'K' : 'k'))?.sq : null
  const at = useMemo(() => new Map(pieces.map((p) => [p.sq, p.code])), [pieces])

  useEffect(() => {
    setSel(null)
    setDrag(null)
    setPromo(null)
  }, [fen])

  const xy = (sq: string): [number, number] => {
    const f = FILES.indexOf(sq[0])
    const r = 8 - Number(sq[1])
    return side === 'w' ? [f, r] : [7 - f, 7 - r]
  }
  const squareAt = (x: number, y: number) => {
    const b = root.current!.getBoundingClientRect()
    const c = Math.floor(((x - b.left) / b.width) * 8)
    const r = Math.floor(((y - b.top) / b.height) * 8)
    if (c < 0 || c > 7 || r < 0 || r > 7) return null
    return side === 'w' ? FILES[c] + (8 - r) : FILES[7 - c] + (r + 1)
  }
  const own = (sq: string) => {
    const p = at.get(sq)
    return !!p && canMove && (p === p.toUpperCase()) === (turn === 'w')
  }
  const attempt = (from: string, to: string) => {
    const m = game.moves({ square: from as 'a1', verbose: true }).filter((x) => x.to === to)
    if (!m.length) return false
    if (m[0].promotion) setPromo({ from, to })
    else onMove!(from + to)
    setSel(null)
    return true
  }
  const activate = (sq: string) => {
    if (sel && sel !== sq && attempt(sel, sq)) return
    setSel(own(sq) && sel !== sq ? sq : null)
  }

  const down = (e: PointerEvent) => {
    if (e.button !== 0 || promo) return
    const sq = squareAt(e.clientX, e.clientY)
    if (!sq) return
    setFocus(sq)
    if (own(sq)) {
      e.currentTarget.setPointerCapture(e.pointerId)
      setDrag({ sq, x: e.clientX, y: e.clientY, moved: false, reselect: sel === sq })
      setSel(sq)
    } else activate(sq)
  }
  const move = (e: PointerEvent) => {
    if (!drag) return
    const b = root.current!.getBoundingClientRect()
    const moved = drag.moved || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > b.width / 80
    setDrag({ ...drag, moved, ...(moved ? { x: e.clientX, y: e.clientY } : {}) })
  }
  const up = (e: PointerEvent) => {
    if (!drag) return
    const d = drag
    setDrag(null)
    if (d.moved) {
      const sq = squareAt(e.clientX, e.clientY)
      if (sq && sq !== d.sq) attempt(d.sq, sq)
    } else if (d.reselect) setSel(null)
  }
  const key = (e: KeyboardEvent) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]
    if (d) {
      const s = side === 'w' ? 1 : -1
      const f = FILES.indexOf(focus[0]) + d[0] * s
      const r = Number(focus[1]) + d[1] * s
      if (f >= 0 && f < 8 && r >= 1 && r <= 8) {
        const sq = FILES[f] + r
        setFocus(sq)
        root.current!.querySelector<HTMLElement>(`[data-sq="${sq}"]`)?.focus()
      }
      e.preventDefault()
      e.stopPropagation()
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      activate(focus)
    } else if (e.key === 'Escape') {
      setSel(null)
      setPromo(null)
    }
  }

  const rect = drag && root.current?.getBoundingClientRect()
  const hover = drag?.moved ? squareAt(drag.x, drag.y) : null
  const cells = side === 'w' ? ALL : [...ALL].reverse()
  const last = lastMove ? [lastMove.slice(0, 2), lastMove.slice(2, 4)] : []

  return (
    <div className={`board theme-${theme} ${animate ? '' : 'still'}`} ref={root} role="grid" aria-label={label} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)} onKeyDown={key} data-fen={fen}>
      {cells.map((sq) => {
        const [c, r] = xy(sq)
        const p = at.get(sq)
        const t = targets.find((m) => m.to === sq)
        const cls = [
          'sq', (c + r) % 2 ? 'dark' : 'light', last.includes(sq) && 'last', sel === sq && 'sel', checked === sq && 'check', marks.includes(sq) && 'mark',
          hover === sq && 'hover', showLegal && t && (t.captured ? 'take' : 'to'),
        ].filter(Boolean).join(' ')
        return (
          <div
            key={sq} data-sq={sq} role="gridcell" tabIndex={sq === focus ? 0 : -1} className={cls}
            aria-label={`${sq}${p ? `, ${p === p.toUpperCase() ? 'white' : 'black'} ${PIECE_NAME[p.toLowerCase()]}` : ''}${t ? ', legal move' : ''}`}
            aria-selected={sel === sq}
          >
            {coordinates && r === 7 && <span className="file">{sq[0]}</span>}
            {coordinates && c === 0 && <span className="rank">{sq[1]}</span>}
          </div>
        )
      })}
      {pieces.map((p) => {
        const [c, r] = xy(p.sq)
        const held = drag?.moved && drag.sq === p.sq && rect
        const style = held
          ? { transform: `translate(${((drag.x - rect.left) / rect.width) * 800 - 50}%, ${((drag.y - rect.top) / rect.height) * 800 - 50}%) scale(1.08)` }
          : { transform: `translate(${c * 100}%, ${r * 100}%)` }
        return (
          <div key={p.key} className={`man${held ? ' held' : ''}`} style={style}>
            <Piece code={p.code} />
          </div>
        )
      })}
      <svg className="arrows" viewBox="0 0 8 8" aria-hidden="true">
        {arrows.map((a, i) => {
          const [x1, y1] = xy(a.from)
          const [x2, y2] = xy(a.to)
          const len = Math.hypot(x2 - x1, y2 - y1)
          if (!len) return null
          const [ux, uy] = [(x2 - x1) / len, (y2 - y1) / len]
          const [sx, sy, ex, ey] = [x1 + 0.5 + ux * 0.3, y1 + 0.5 + uy * 0.3, x2 + 0.5 - ux * 0.38, y2 + 0.5 - uy * 0.38]
          return (
            <g key={`${a.from}${a.to}${i}`} className={`arrow ${a.tone ?? 'best'}`}>
              <line x1={sx} y1={sy} x2={ex} y2={ey} />
              <polygon points={`${ex + ux * 0.32},${ey + uy * 0.32} ${ex - uy * 0.2},${ey + ux * 0.2} ${ex + uy * 0.2},${ey - ux * 0.2}`} />
            </g>
          )
        })}
      </svg>
      {badge && (
        <div className={`badge ${badge.tone}`} style={{ left: `${(xy(badge.sq)[0] + 1) * 12.5}%`, top: `${xy(badge.sq)[1] * 12.5}%` }}>
          {badge.glyph}
        </div>
      )}
      {promo && (
        <div className="promo" role="dialog" aria-label="Choose promotion piece" onPointerDown={(e) => e.stopPropagation()}>
          <div className="promo-row">
            {['q', 'r', 'b', 'n'].map((k, i) => (
              <button key={k} autoFocus={i === 0} aria-label={PIECE_NAME[k]} onClick={() => { onMove!(promo.from + promo.to + k); setPromo(null) }}>
                <Piece code={turn === 'w' ? k.toUpperCase() : k} />
              </button>
            ))}
          </div>
          <button className="btn quiet" onClick={() => setPromo(null)}>Cancel</button>
        </div>
      )}
    </div>
  )
}
