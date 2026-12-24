/** Small helpers around chess.js, which the interface uses for rules display and notation. */
import { Chess, type Move } from 'chess.js'
import type { Side } from '../engine/types'

export const PIECE_NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }
export const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }
export const other = (s: Side): Side => (s === 'w' ? 'b' : 'w')
export const sideIndex = (s: Side): 0 | 1 => (s === 'w' ? 0 : 1)
export const turnOf = (fen: string) => fen.split(' ')[1] as Side

export function play(c: Chess, uci: string): Move | null {
  try {
    return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
  } catch {
    return null
  }
}
/** Plays UCI moves and returns SAN; stops silently at the first illegal one. */
export function sanLine(fen: string, uci: string[], max = 99): string[] {
  const c = new Chess(fen)
  const out: string[] = []
  for (const m of uci.slice(0, max)) {
    const r = play(c, m)
    if (!r) break
    out.push(r.san)
  }
  return out
}
/** "12. Nf3 Nc6 13. d4" with correct move numbers for any starting position. */
export function numbered(fen: string, sans: string[]): string {
  const f = fen.split(' ')
  let n = Number(f[5] ?? 1)
  let white = f[1] === 'w'
  return sans
    .map((s, i) => {
      const p = white ? `${n}. ` : i === 0 ? `${n}… ` : ''
      if (!white) n++
      white = !white
      return p + s
    })
    .join(' ')
}
export function fenAfter(fen: string, uci: string[]): string {
  const c = new Chess(fen)
  for (const m of uci) if (!play(c, m)) break
  return c.fen()
}
/** FENs before each move plus the final one. */
export function positions(start: string, uci: string[]): string[] {
  const c = new Chess(start)
  const out = [c.fen()]
  for (const m of uci) {
    if (!play(c, m)) break
    out.push(c.fen())
  }
  return out
}
/** Material balance (pawn units) from the view of `side`. */
export function material(fen: string, side: Side): number {
  let v = 0
  for (const ch of fen.split(' ')[0]) {
    const p = PIECE_VALUE[ch.toLowerCase()]
    if (p) v += (ch === ch.toUpperCase()) === (side === 'w') ? p : -p
  }
  return v
}
/** The same board with the other side to move; null while in check. */
export function passTurn(fen: string): string | null {
  const c = new Chess(fen)
  if (c.inCheck()) return null
  const f = fen.split(' ')
  f[1] = other(f[1] as Side)
  f[3] = '-'
  try {
    new Chess(f.join(' '))
    return f.join(' ')
  } catch {
    return null
  }
}
export function pieceAt(fen: string, sq: string) {
  return new Chess(fen).get(sq as Parameters<Chess['get']>[0]) ?? null
}
export function legalUci(fen: string): string[] {
  return new Chess(fen).moves({ verbose: true }).map((m) => m.lan)
}
export interface GameEnd { over: boolean; result: 1 | 0.5 | 0 | null; reason: string }
/** Result from White's view. */
export function gameEnd(c: Chess): GameEnd {
  if (c.isCheckmate()) return { over: true, result: c.turn() === 'w' ? 0 : 1, reason: 'checkmate' }
  if (c.isStalemate()) return { over: true, result: 0.5, reason: 'stalemate' }
  if (c.isInsufficientMaterial()) return { over: true, result: 0.5, reason: 'insufficient material' }
  if (c.isThreefoldRepetition()) return { over: true, result: 0.5, reason: 'threefold repetition' }
  if (c.isDrawByFiftyMoves()) return { over: true, result: 0.5, reason: 'fifty-move rule' }
  return { over: false, result: null, reason: '' }
}
