/** Shared engine-side types. Scores are centipawns from the side to move unless noted. */

export type Side = 'w' | 'b'

/** Mate scores are folded into one comparable number: MATE_SCORE minus the distance in moves. */
export const MATE_SCORE = 100_000

export interface Line {
  uci: string
  pv: string[]
  score: number
  /** Moves to mate (positive: side to move mates), or null. */
  mate: number | null
  depth: number
}

export interface Analysis {
  fen: string
  lines: Line[]
  depth: number
  nodes: number
  nps: number
  timeMs: number
}

export interface SearchOptions {
  depth?: number
  nodes?: number
  movetime?: number
  multipv?: number
  searchmoves?: string[]
  /** Moves leading to the position, so that repetitions are seen. */
  history?: { start: string; moves: string[] }
  onUpdate?: (a: Analysis) => void
  signal?: AbortSignal
}

export type EvalGroup = 'material' | 'placement' | 'mobility' | 'passed' | 'pawns' | 'king' | 'threats' | 'pieces' | 'space'
type Pair<T> = [white: T, black: T]

/** Facts about a position, computed by the engine core (`angel insight`). */
export interface Insight {
  fen: string
  check: boolean
  /** 24 with all pieces on the board, 0 in a pawn ending. */
  phase: number
  /** Static evaluation, White's view. */
  eval: number
  groups: Record<EvalGroup, number>
  hanging: { sq: string; piece: string; color: 0 | 1; gain: number; by: string }[]
  loose: Pair<string[]>
  pins: { color: 0 | 1; sq: string; by: string; behind: string; absolute: boolean }[]
  isolated: Pair<string[]>
  doubled: Pair<string[]>
  passed: Pair<string[]>
  outposts: Pair<string[]>
  /** Attack weight against each king. */
  pressure: Pair<number>
  material: Pair<number>
  mobility: Pair<number>
  center: Pair<number>
  blocked: number
  open: number
  tension: number
  legal: number
  captures: number
  checks: number
}

export type MotifKind =
  | 'mate' | 'back_rank' | 'promotion' | 'hanging' | 'wins_exchange' | 'double_check' | 'fork' | 'pin'
  | 'skewer' | 'discovered_attack' | 'discovered_check' | 'removes_defender' | 'double_attack' | 'trapped'

export interface MoveFacts {
  move: string
  san: string
  see: number
  check: boolean
  capture: boolean
  motifs: { kind: MotifKind; squares: string[] }[]
}

export interface TrainingGame { start: string; moves: string; result: number; reason: string; positions: number }
export interface TuneResult {
  rows: number; k: number
  trainBefore: number; trainAfter: number; holdoutBefore: number; holdoutAfter: number
}
export interface MatchResult { win: number; draw: number; loss: number; elo: number; margin: number }
