/**
 * Opening reference: 3,800 named lines from the Lichess opening tables (public domain, CC0).
 * It contains names and moves only, so nothing here claims popularity or win rates.
 */
import type { Side } from '../types'

export interface OpeningName { eco: string; name: string }
export interface BookMove {
  uci: string
  /** Name reached by exactly this move, if the move completes a named line. */
  opening: OpeningName | null
  /** Number of named reference lines that continue through this move. */
  lines: number
}
interface Node { next: Map<string, Node>; opening: OpeningName | null; lines: number }
type Row = [eco: string, name: string, moves: string, epd: string]

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
export const epd = (fen: string) => fen.split(' ').slice(0, 4).join(' ')

export class OpeningBook {
  private root: Node = { next: new Map(), opening: null, lines: 0 }
  private byPosition = new Map<string, OpeningName>()
  readonly rows: Row[]

  constructor(rows: Row[]) {
    this.rows = rows
    for (const [eco, name, moves, pos] of rows) {
      let n = this.root
      n.lines++
      for (const m of moves.split(' ')) {
        let c = n.next.get(m)
        if (!c) n.next.set(m, (c = { next: new Map(), opening: null, lines: 0 }))
        c.lines++
        n = c
      }
      n.opening = { eco, name }
      this.byPosition.set(pos, n.opening)
    }
  }
  private walk(moves: string[]): Node | null {
    let n: Node | undefined = this.root
    for (const m of moves) {
      n = n.next.get(m)
      if (!n) return null
    }
    return n
  }
  /** Reference continuations after a move sequence from the standard start. */
  continuations(moves: string[]): BookMove[] {
    const n = this.walk(moves)
    if (!n) return []
    return [...n.next].map(([uci, c]) => ({ uci, opening: c.opening, lines: c.lines })).sort((a, b) => b.lines - a.lines)
  }
  /** Name of a position, found by transposition as well as by move order. */
  nameOf(fen: string): OpeningName | null {
    return this.byPosition.get(epd(fen)) ?? null
  }
  /** Deepest named position in a game, given the FEN after each move. */
  identify(fensAfterMoves: string[]): (OpeningName & { ply: number }) | null {
    for (let i = Math.min(fensAfterMoves.length, 40) - 1; i >= 0; i--) {
      const o = this.nameOf(fensAfterMoves[i])
      if (o) return { ...o, ply: i + 1 }
    }
    return null
  }
}

/** "Sicilian Defense: Najdorf Variation" -> "Sicilian Defense". */
export const family = (name: string) => name.split(':')[0]

let loading: Promise<OpeningBook> | null = null
export function loadBook(): Promise<OpeningBook> {
  return (loading ??= import('./openings.json').then((m) => new OpeningBook(m.default as unknown as Row[])))
}

export const sideToMove = (fen: string) => fen.split(' ')[1] as Side
