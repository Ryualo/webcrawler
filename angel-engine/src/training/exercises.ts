/** Exercises extracted from reviewed games and validated by a deeper engine search. */
import { fenAfter, numbered, sanLine, turnOf } from '../analysis/chess'
import { judge, winPct } from '../analysis/judge'
import { leadMotif, lineGain, MOTIF_LABEL } from '../coach/explain'
import type { MoveReview } from '../coach/review'
import type { EngineClient } from '../engine/client'
import { isMate } from '../engine/protocol'
import type { Exercise, ExerciseTheme, GameRecord } from '../player/records'
import type { Weakness } from '../player/profile'

export const THEME_LABEL: Record<ExerciseTheme, string> = {
  tactics: 'Tactical calculation', defense: 'Defensive awareness', opening: 'Opening preparation', strategy: 'Middlegame strategy',
  endgame: 'Endgame technique', threats: 'Threat recognition', positional: 'Positional understanding', calculation: 'Calculation depth',
}
export const THEME_TASK: Record<ExerciseTheme, string> = {
  tactics: 'Find the move that wins something.',
  defense: 'You are under pressure. Find the most resilient move.',
  opening: 'You reached this position before. Find a better move.',
  strategy: 'Find the strongest plan and its first move.',
  endgame: 'Find the most precise move.',
  threats: 'Play for your opponent: what is their strongest reply?',
  positional: 'No tactics decide here. Which move improves the position most?',
  calculation: 'Calculate to the end and play every move of the line.',
}

export interface Seed { theme: ExerciseTheme; fen: string; best: string; source: Exercise['source'] }

/** Which exercises a reviewed move suggests. */
export function seedsFrom(m: MoveReview, source: Exercise['source']): Seed[] {
  const out: Seed[] = []
  const bad = m.klass === 'mistake' || m.klass === 'blunder' || m.klass === 'inaccuracy'
  if (m.forced || !bad) return out
  if (m.chance && !m.chanceTaken) {
    out.push({ theme: isMate(m.bestScore) && m.bestPv.length > 2 ? 'calculation' : 'tactics', fen: m.fen, best: m.bestUci, source })
  } else {
    const theme: ExerciseTheme =
      m.phase === 'endgame' ? 'endgame'
      : m.phase === 'opening' ? 'opening'
      : m.terrain.includes('under_attack') || m.terrain.includes('worse') ? 'defense'
      : m.terrain.includes('closed') || !m.terrain.includes('tactical') ? 'positional'
      : 'strategy'
    out.push({ theme, fen: m.fen, best: m.bestUci, source })
  }
  // The reply that punished the mistake trains threat recognition.
  if (m.allowed && m.replyLine.length) {
    const fen = fenAfter(m.fen, [m.uci])
    out.push({ theme: 'threats', fen, best: '', source })
  }
  return out
}

/**
 * Searches the position again, deeper, and keeps it only if it makes a fair question: a clear
 * best move for tactics, at most three near-equal moves otherwise.
 */
export async function buildExercise(engine: EngineClient, s: Seed, now: number, signal?: AbortSignal, nodes = 400_000): Promise<Exercise | null> {
  const a = await engine.analyse(s.fen, { nodes, multipv: 5, signal })
  if (a.lines.length < 2) return null
  const top = a.lines[0]
  const sharp = s.theme === 'tactics' || s.theme === 'threats' || s.theme === 'calculation'
  const tol = sharp ? 25 : 18
  const accept = a.lines.filter((l) => (isMate(top.score) && top.score > 0 ? l.score === top.score : l.score >= top.score - tol))
  const rest = a.lines[accept.length]
  const drop = rest ? winPct(top.score) - winPct(rest.score) : 0
  if (accept.length > (sharp ? 1 : 3) || !rest) return null
  if (drop < (sharp ? 9 : 3)) return null
  if (s.best && !accept.some((l) => l.uci === s.best) && sharp) return null
  const side = turnOf(s.fen)
  const facts = await engine.facts(s.fen, top.uci, signal)
  const lead = leadMotif(facts)
  const gain = lineGain(s.fen, top.pv, side)
  if (sharp && gain < 1 && !(isMate(top.score) && top.score > 0)) return null
  // For calculation, the line runs to the mate or until the gain is in hand.
  let depth = 1
  if (s.theme === 'calculation' || (s.theme === 'tactics' && top.pv.length >= 5)) {
    if (isMate(top.score) && top.score > 0) depth = Math.min(4, Math.ceil(top.pv.length / 2))
    else while (depth < 3 && lineGain(s.fen, top.pv.slice(0, depth * 2 - 1), side) < gain && top.pv.length >= depth * 2 + 1) depth++
  }
  const theme: ExerciseTheme = s.theme === 'tactics' && depth >= 3 ? 'calculation' : s.theme
  const line = top.pv.slice(0, Math.max(depth * 2 - 1, Math.min(6, top.pv.length)))
  const text = numbered(s.fen, sanLine(s.fen, line))
  const why = isMate(top.score) && top.score > 0
    ? `It forces mate: ${text}`
    : sharp
      ? `${facts.san} ${lead ? `works through ${MOTIF_LABEL[lead.kind]}` : 'wins material'}: ${text}`
      : `Angel rates ${accept.length > 1 ? 'these moves' : 'this move'} clearly ahead of the alternatives (next best is ${(Math.min(9.99, (top.score - rest.score) / 100)).toFixed(2)} pawns worse): ${text}`
  const from = top.uci.slice(0, 2)
  const piece = { N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king', O: 'king' }[facts.san[0]] ?? 'pawn'
  return {
    id: `${s.theme}:${s.fen.split(' ').slice(0, 4).join(' ')}`,
    theme, fen: s.fen, accept: accept.map((l) => l.uci), line, depth,
    motif: lead && sharp ? lead.kind : null, source: s.source, explanation: why,
    hints: [
      lead && sharp ? `Look for ${MOTIF_LABEL[lead.kind]}.` : sharp ? 'There is a forcing move.' : 'Compare what each piece is doing. Which one could do more?',
      `Move the ${piece}.`,
      `The ${piece} on ${from} is the one.`,
    ],
    created: now, box: 0, due: now, attempts: 0, solved: 0, streak: 0, lastResult: null,
  }
}

/** New exercises from a reviewed game, worst mistakes first. */
export async function exercisesFromGame(engine: EngineClient, g: GameRecord, known: Set<string>, now: number, max = 6, signal?: AbortSignal): Promise<Exercise[]> {
  const mine = (g.reviews ?? []).filter((r) => r.side === g.userSide).sort((a, b) => b.loss - a.loss)
  const out: Exercise[] = []
  for (const m of mine) {
    for (const s of seedsFrom(m, { type: 'game', gameId: g.id, ply: m.ply })) {
      if (out.length >= max) return out
      if (known.has(`${s.theme}:${s.fen.split(' ').slice(0, 4).join(' ')}`)) continue
      const e = await buildExercise(engine, s, now, signal)
      if (e && !out.some((o) => o.id === e.id)) out.push(e)
    }
  }
  return out
}

export interface AnswerCheck { correct: boolean; note: string; refutation: string[] }

/** Checks one move against the solution; unlisted moves are judged by the engine, not rejected. */
export async function checkAnswer(engine: EngineClient, e: Exercise, step: number, fen: string, uci: string, signal?: AbortSignal): Promise<AnswerCheck> {
  if (step === 0 ? e.accept.includes(uci) : e.line[step * 2] === uci) return { correct: true, note: '', refutation: [] }
  const a = await engine.analyse(fen, { nodes: 200_000, multipv: 1, signal })
  const after = fenAfter(fen, [uci])
  const r = await engine.analyse(after, { nodes: 200_000, multipv: 1, signal })
  const best = a.lines[0].score
  const played = r.lines[0] ? -r.lines[0].score : best
  const j = judge(best, played, uci === a.lines[0].uci)
  if (j.loss < 1.5 && (!isMate(best) || (isMate(played) && played > 0))) {
    return { correct: true, note: 'Not the listed solution, but Angel rates it just as highly.', refutation: [] }
  }
  return { correct: false, note: `This gives away ${j.loss.toFixed(0)}% win chance.`, refutation: sanLine(after, r.lines[0]?.pv ?? [], 5) }
}

/** The next exercises: due ones first, ordered by how well they match current weaknesses. */
export function queue(all: Exercise[], weak: Weakness[], now: number, theme: ExerciseTheme | null): Exercise[] {
  const value = (e: Exercise) => {
    let v = e.source.type === 'game' ? 2 : 0
    for (const w of weak) if (w.theme === e.theme) v += w.weight * (w.motif && w.motif === e.motif ? 2 : 1)
    if (e.attempts && !e.lastResult) v += 3
    return v
  }
  return all.filter((e) => e.due <= now && (!theme || e.theme === theme)).sort((a, b) => value(b) - value(a) || a.due - b.due)
}
