/** What is stored about games and training. Everything in the player model derives from these. */
import type { MoveReview } from '../coach/review'
import type { Decision } from '../engine/adaptive/choose'
import type { PersonalityId } from '../engine/adaptive/style'
import type { MotifKind, Side } from '../engine/types'

export interface GameRecord {
  id: string
  /** Epoch ms. */
  date: number
  mode: 'challenge' | 'coach' | 'import'
  userSide: Side
  /** From the user's view; null while unfinished or unknown. */
  score: 1 | 0.5 | 0 | null
  reason: string
  start: string
  moves: string[]
  pgn: string
  finalFen: string
  opening: { eco: string; name: string } | null
  opponent: { name: string; level: number | null; personality: PersonalityId | null; adapted: boolean }
  /** Coach games may contain take-backs and hints; they are kept out of strength estimates. */
  assisted: boolean
  /** Null until the engine has reviewed the game. */
  reviews: MoveReview[] | null
  /** Engine score after every ply, White's view. */
  evals: number[]
  decisions: Decision[]
  notes?: Record<number, string>
}

export type ExerciseTheme =
  | 'tactics' | 'defense' | 'opening' | 'strategy' | 'endgame' | 'threats' | 'positional' | 'calculation'

export interface Exercise {
  id: string
  theme: ExerciseTheme
  /** Position shown; the user moves for the side to move (for threats: finds the opponent's idea). */
  fen: string
  /** Accepted first moves, best first. */
  accept: string[]
  /** Best line; for calculation exercises the user has to find every own move in it. */
  line: string[]
  /** Number of own moves the user must find. */
  depth: number
  motif: MotifKind | null
  source: { type: 'game'; gameId: string; ply: number } | { type: 'angel' }
  explanation: string
  hints: string[]
  created: number
  // Spaced repetition
  box: number
  due: number
  attempts: number
  solved: number
  streak: number
  lastResult: boolean | null
}

export interface Attempt {
  id?: number
  exerciseId: string
  theme: ExerciseTheme
  motif: MotifKind | null
  date: number
  correct: boolean
  hintsUsed: number
  ms: number
}
