/**
 * Explanations built only from engine facts: search lines, static exchanges, detected motifs
 * and evaluation terms. Every reason carries the line or number that supports it.
 */
import { Chess } from 'chess.js'
import { material, numbered, PIECE_NAME, PIECE_VALUE, play, sideIndex, sanLine } from '../analysis/chess'
import { mateIn } from '../analysis/judge'
import { isMate } from '../engine/protocol'
import type { EvalGroup, Insight, MotifKind, MoveFacts, Side } from '../engine/types'

export type ReasonKind =
  | 'missed_mate' | 'allowed_mate' | 'hung_piece' | 'loses_material' | 'missed_tactic' | 'allowed_tactic'
  | 'missed_material' | 'king_safety' | 'pawn_structure' | 'activity' | 'outpost' | 'space' | 'passed_pawn' | 'none'

export interface Reason {
  kind: ReasonKind
  text: string
  /** The variation or measurement behind the text. */
  evidence: string
  squares: string[]
  motif?: MotifKind
}

export const MOTIF_LABEL: Record<MotifKind, string> = {
  mate: 'checkmate', back_rank: 'back-rank mate', promotion: 'promotion', hanging: 'an undefended piece',
  wins_exchange: 'a favourable exchange', double_check: 'double check', fork: 'a fork', pin: 'a pin', skewer: 'a skewer',
  discovered_attack: 'a discovered attack', discovered_check: 'a discovered check',
  removes_defender: 'removing a defender', double_attack: 'a double attack', trapped: 'a trapped piece',
}
/** Order in which motifs are most worth teaching when a move has several. */
const PRIORITY: MotifKind[] = ['back_rank', 'mate', 'fork', 'skewer', 'discovered_check', 'double_check', 'discovered_attack',
  'removes_defender', 'trapped', 'pin', 'double_attack', 'hanging', 'promotion', 'wins_exchange']
export function leadMotif(f: MoveFacts | null) {
  if (!f) return null
  return [...f.motifs].sort((a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind))[0] ?? null
}

/** Net material the mover gains over a line, counted where the captures have settled. */
export function lineGain(fen: string, pv: string[], side: Side, maxPlies = 8): number {
  const c = new Chess(fen)
  const start = material(fen, side)
  let settled = 0
  let open: string | null = null
  for (const m of pv.slice(0, maxPlies)) {
    const r = play(c, m)
    if (!r) break
    // Between a capture and the recapture the balance is misleading, so record it only after
    // quiet moves.
    open = r.captured || r.promotion ? r.to : null
    if (!open) settled = material(c.fen(), side) - start
  }
  if (open) {
    // The line stops in mid-exchange: assume the last capturer is lost if it can be retaken.
    const now = material(c.fen(), side) - start
    const retake = c.moves({ verbose: true }).some((m) => m.to === open && m.captured)
    const v = PIECE_VALUE[c.get(open as 'a1')!.type]
    settled = retake ? now + (c.turn() === side ? v : -v) : now
  }
  return settled
}

const pieceOn = (fen: string, sq: string) => {
  const p = new Chess(fen).get(sq as 'a1')
  return p ? PIECE_NAME[p.type] : 'piece'
}
const listPieces = (fen: string, sqs: string[]) => {
  const n = sqs.map((s) => `${pieceOn(fen, s)} on ${s}`)
  return n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n.at(-1)}` : n[0]
}
function gainWords(units: number): string {
  if (units >= 8) return 'a queen'
  if (units >= 5) return 'a rook or more'
  if (units >= 3) return 'a piece'
  if (units >= 2) return 'the exchange or two pawns'
  return 'a pawn'
}

export interface ExplainInput {
  before: string
  mover: Side
  playedUci: string
  playedSan: string
  bestUci: string
  bestSan: string
  bestScore: number
  playedScore: number
  bestPv: string[]
  /** Opponent's best line after the played move (starts with the reply). */
  replyPv: string[]
  insightPlayed: Insight
  insightBest: Insight
  bestFacts: MoveFacts | null
  replyFacts: MoveFacts | null
}

const GROUP_TEXT: Partial<Record<EvalGroup, [ReasonKind, string]>> = {
  king: ['king_safety', 'Your king becomes more vulnerable than it needs to be.'],
  pawns: ['pawn_structure', 'This weakens your pawn structure.'],
  mobility: ['activity', 'Your pieces end up less active than after the best move.'],
  pieces: ['activity', 'Your pieces work together less well than after the best move.'],
  placement: ['activity', 'Your pieces land on weaker squares than after the best move.'],
  space: ['space', 'You give up space and influence in the centre.'],
  passed: ['passed_pawn', 'The passed-pawn balance shifts against you.'],
}

export function explain(x: ExplainInput): Reason[] {
  const out: Reason[] = []
  const c = new Chess(x.before)
  play(c, x.playedUci)
  const after = c.fen()
  const me = sideIndex(x.mover)
  const bestLine = numbered(x.before, sanLine(x.before, x.bestPv, 7))
  const replyLine = numbered(after, sanLine(after, x.replyPv, 6))

  if (isMate(x.bestScore) && x.bestScore > 0 && !(isMate(x.playedScore) && x.playedScore > 0)) {
    out.push({ kind: 'missed_mate', text: `You had a forced mate in ${mateIn(x.bestScore)}.`, evidence: bestLine, squares: [], motif: 'mate' })
  }
  if (isMate(x.playedScore) && x.playedScore < 0 && !(isMate(x.bestScore) && x.bestScore < 0)) {
    out.push({ kind: 'allowed_mate', text: `Your opponent can now force mate in ${mateIn(x.playedScore)}.`, evidence: replyLine, squares: [] })
  }

  const lost = lineGain(after, x.replyPv, x.mover) // negative when the mover loses material
  const reply = x.replyPv[0]
  if (!out.some((r) => r.kind === 'allowed_mate') && reply) {
    const target = reply.slice(2, 4)
    const hung = x.insightPlayed.hanging.find((h) => h.color === me && h.sq === target && h.gain >= 90)
    if (hung && lost < 0) {
      const loose = x.insightPlayed.loose[me].includes(target)
      const name = pieceOn(after, target)
      const moved = x.playedUci.slice(2, 4) === target
      out.push({
        kind: 'hung_piece',
        text: loose
          ? moved ? `You moved your ${name} to ${target}, where nothing defends it.` : `You left your ${name} on ${target} undefended.`
          : `Your ${name} on ${target} is not defended well enough.`,
        evidence: replyLine, squares: [target], motif: 'hanging',
      })
    }
    const m = leadMotif(x.replyFacts)
    if (m && m.kind !== 'hanging' && m.kind !== 'wins_exchange' && m.kind !== 'mate' && (lost <= -1 || m.kind === 'back_rank')) {
      const mine = listPieces(after, m.squares.filter((s) => c.get(s as 'a1')?.color === x.mover && s !== target))
      out.push({
        kind: 'allowed_tactic',
        text: m.kind === 'removes_defender'
          ? `Your opponent can capture a piece that was defending${mine ? ` your ${mine}` : ' another one'}.`
          : `You allowed ${MOTIF_LABEL[m.kind]}${mine ? ` against your ${mine}` : ''}.`,
        evidence: replyLine, squares: m.squares, motif: m.kind,
      })
    }
    if (lost <= -1 && !out.some((r) => r.kind === 'hung_piece')) {
      out.push({ kind: 'loses_material', text: `Your opponent can now win ${gainWords(-lost)}.`, evidence: replyLine, squares: [target] })
    }
  }

  if (!out.some((r) => r.kind === 'missed_mate') && x.bestUci !== x.playedUci) {
    const gain = lineGain(x.before, x.bestPv, x.mover)
    const m = leadMotif(x.bestFacts)
    if (gain >= 1 && gain > Math.max(0, lost)) {
      if (m && m.kind !== 'wins_exchange' && m.kind !== 'mate') {
        out.push({
          kind: 'missed_tactic',
          text: m.kind === 'hanging'
            ? `You could have captured the undefended ${pieceOn(x.before, m.squares[0])} on ${m.squares[0]}.`
            : `You missed a tactical opportunity: ${x.bestSan} is ${MOTIF_LABEL[m.kind]}.`,
          evidence: bestLine, squares: m.squares, motif: m.kind,
        })
      } else {
        out.push({ kind: 'missed_material', text: `${x.bestSan} would have won ${gainWords(gain)}.`, evidence: bestLine, squares: [x.bestUci.slice(2, 4)] })
      }
    }
  }

  // Positional reasons only when tactics do not already explain the loss.
  if (!out.length) {
    const p = x.insightPlayed
    const b = x.insightBest
    const sign = x.mover === 'w' ? 1 : -1
    const newWeak = (k: 'isolated' | 'doubled') => p[k][me].filter((s) => !b[k][me].includes(s))
    const iso = newWeak('isolated')
    const dbl = newWeak('doubled')
    const opp = p.outposts[1 - me].filter((s) => !b.outposts[1 - me].includes(s))
    if (iso.length) out.push({ kind: 'pawn_structure', text: `This leaves you with an isolated pawn on ${iso[0]}.`, evidence: groupDelta('pawns'), squares: iso })
    if (dbl.length) out.push({ kind: 'pawn_structure', text: `This leaves you with doubled pawns on the ${dbl[0][0]}-file.`, evidence: groupDelta('pawns'), squares: dbl })
    if (opp.length) out.push({ kind: 'outpost', text: `You allowed your opponent to occupy an important square: ${opp[0]}.`, evidence: groupDelta('pieces'), squares: opp })
    const drops = (Object.keys(GROUP_TEXT) as EvalGroup[])
      .map((g) => ({ g, d: sign * (p.groups[g] - b.groups[g]) }))
      .filter((v) => v.d <= -12)
      .sort((u, v) => u.d - v.d)
    for (const { g } of drops.slice(0, 2)) {
      const [kind, text] = GROUP_TEXT[g]!
      if (!out.some((r) => r.kind === kind)) out.push({ kind, text, evidence: groupDelta(g), squares: [] })
    }
    function groupDelta(g: EvalGroup) {
      const d = (sign * (p.groups[g] - b.groups[g])) / 100
      return `${g} term ${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(2)} compared with ${x.bestSan}`
    }
  }
  if (!out.length) {
    out.push({
      kind: 'none',
      text: `${x.bestSan} keeps more of your advantage; the difference only shows several moves later.`,
      evidence: bestLine, squares: [],
    })
  }
  return out.slice(0, 3)
}
