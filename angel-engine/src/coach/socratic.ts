/** Questions before answers: compares the user's own reasoning with what the engine finds. */
import { Chess } from 'chess.js'
import { fenAfter, numbered, passTurn, PIECE_NAME, sanLine, sideIndex, turnOf } from '../analysis/chess'
import { judge } from '../analysis/judge'
import type { EngineClient } from '../engine/client'
import { isMate } from '../engine/protocol'
import type { Analysis, Insight } from '../engine/types'
import { leadMotif, lineGain, MOTIF_LABEL } from './explain'

export type QuestionId = 'threat' | 'loose' | 'candidates' | 'reply' | 'tactic'
export const QUESTIONS: { id: QuestionId; ask: string; placeholder: string }[] = [
  { id: 'threat', ask: 'What is your opponent threatening?', placeholder: 'e.g. Bxf7+, or "nothing"' },
  { id: 'loose', ask: 'Which of your pieces are undefended?', placeholder: 'e.g. knight d5, b2 — or "none"' },
  { id: 'candidates', ask: 'Which moves are you considering?', placeholder: 'e.g. Nf3, Bb5, O-O' },
  { id: 'reply', ask: 'What is the strongest reply to your first idea?', placeholder: 'e.g. Nxe4' },
  { id: 'tactic', ask: 'Is there a tactical opportunity?', placeholder: 'e.g. fork with Nc7+, or "no"' },
]
export type Answers = Partial<Record<QuestionId, string>>
export type Verdict = 'right' | 'partly' | 'missed' | 'skipped'
export interface Feedback { id: QuestionId; verdict: Verdict; text: string; squares: string[] }

export interface PositionFacts {
  fen: string
  insight: Insight
  analysis: Analysis
  /** Opponent's best line if it were their move, and what it wins (pawn units, 99 for mate). */
  threat: { san: string; uci: string; line: string; gain: number } | null
  tactic: { san: string; text: string; line: string; squares: string[] } | null
}

export async function gatherFacts(engine: EngineClient, fen: string, nodes: number, signal?: AbortSignal): Promise<PositionFacts> {
  const side = turnOf(fen)
  const analysis = await engine.analyse(fen, { nodes, multipv: 4, signal })
  const insight = await engine.insight(fen, signal)
  const pass = passTurn(fen)
  let threat: PositionFacts['threat'] = null
  if (pass) {
    const t = (await engine.analyse(pass, { nodes: nodes / 2, multipv: 1, signal })).lines[0]
    if (t) {
      const gain = isMate(t.score) && t.score > 0 ? 99 : lineGain(pass, t.pv, turnOf(pass))
      if (gain >= 1) threat = { san: sanLine(pass, [t.uci])[0], uci: t.uci, gain, line: sanLine(pass, t.pv, 5).join(' ') }
    }
  }
  let tactic: PositionFacts['tactic'] = null
  const top = analysis.lines[0]
  if (top) {
    const f = await engine.facts(fen, top.uci, signal)
    const m = leadMotif(f)
    const mate = isMate(top.score) && top.score > 0
    if (mate || (m && lineGain(fen, top.pv, side) >= 1)) {
      tactic = {
        san: f.san, squares: m?.squares ?? [], line: numbered(fen, sanLine(fen, top.pv, 7)),
        text: mate ? 'a forced mate' : MOTIF_LABEL[m!.kind],
      }
    }
  }
  return { fen, insight, analysis, threat, tactic }
}

const NONE = /\b(no|none|nothing|nope|not really|don'?t see)\b/i
const squaresIn = (t: string) => [...new Set(t.toLowerCase().match(/[a-h][1-8]/g) ?? [])]
/** Legal moves mentioned in free text, in the order they are mentioned; SAN without decoration or UCI. */
export function movesIn(fen: string, text: string): { san: string; uci: string }[] {
  const plain = (s: string) => s.replace(/[+#=x!?-]/g, '').replace(/0/g, 'O')
  const legal = new Chess(fen).moves({ verbose: true })
  const found = (text.match(/[A-Za-z0-9+#=!?-]+/g) ?? []).map((w) => legal.find((m) => plain(m.san) === plain(w) || m.lan === plain(w).toLowerCase()))
  return [...new Set(found)].flatMap((m) => (m ? [{ san: m.san, uci: m.lan }] : []))
}

export async function assess(engine: EngineClient, f: PositionFacts, a: Answers, signal?: AbortSignal): Promise<Feedback[]> {
  const out: Feedback[] = []
  const me = sideIndex(turnOf(f.fen))
  const c = new Chess(f.fen)
  const name = (sq: string) => `${PIECE_NAME[c.get(sq as 'a1')?.type ?? 'p']} on ${sq}`
  const said = (id: QuestionId) => a[id]?.trim() ?? ''
  const add = (id: QuestionId, verdict: Verdict, text: string, squares: string[] = []) => out.push({ id, verdict, text, squares })

  {
    const t = said('threat')
    const what = f.threat && `${f.threat.san} is the threat${f.threat.gain >= 99 ? ', and it leads to mate' : ''}: ${f.threat.line}.`
    if (!t) add('threat', 'skipped', what ?? 'No concrete threat: if you passed, your opponent would win nothing by force.')
    else if (!f.threat) add('threat', NONE.test(t) ? 'right' : 'partly', NONE.test(t) ? 'Right, there is no concrete threat.' : 'Good to stay alert, but the engine finds nothing your opponent could win by force right now.')
    else {
      const pass = passTurn(f.fen)!
      const hit = movesIn(pass, t).some((m) => m.uci === f.threat!.uci)
      const near = squaresIn(t).includes(f.threat.uci.slice(2, 4))
      add('threat', hit ? 'right' : near ? 'partly' : 'missed', hit ? `Yes. ${what}` : near ? `You looked at the right square. ${what}` : what!, [f.threat.uci.slice(0, 2), f.threat.uci.slice(2, 4)])
    }
  }
  {
    const t = said('loose')
    const hanging = f.insight.hanging.filter((h) => h.color === me).map((h) => h.sq)
    // Unattacked pieces at home, like unmoved rooks, are nominally loose but teach nothing.
    const home = me === 0 ? '1' : '8'
    const real = [...new Set([...f.insight.loose[me].filter((s) => s[1] !== home), ...hanging])]
    const named = squaresIn(t).filter((s) => c.get(s as 'a1')?.color === c.turn())
    const found = real.filter((s) => named.includes(s))
    const text = real.length ? `Undefended or insufficiently defended: ${real.map(name).join(', ')}.` : 'All your pieces are defended.'
    if (!t) add('loose', 'skipped', text, real)
    else if (!real.length) add('loose', named.length ? 'partly' : 'right', text)
    else add('loose', found.length === real.length ? 'right' : found.length ? 'partly' : 'missed', text, real)
  }
  const best = f.analysis.lines[0]
  const ideas = movesIn(f.fen, said('candidates'))
  {
    if (!best) add('candidates', 'skipped', 'The game is over.')
    else if (!ideas.length) add('candidates', 'skipped', 'Write down two or three candidate moves before you calculate any of them.')
    else {
      const parts: string[] = []
      let ok = 0
      for (const m of ideas.slice(0, 4)) {
        let s = f.analysis.lines.find((l) => l.uci === m.uci)?.score
        if (s === undefined) s = (await engine.analyse(f.fen, { nodes: 60_000, searchmoves: [m.uci], signal })).lines[0]?.score ?? 0
        const j = judge(best.score, s, m.uci === best.uci)
        if (j.loss < 4) ok++
        parts.push(`${m.san} ${j.loss < 1.5 ? 'is among the strongest moves' : j.loss < 4 ? 'is playable' : j.loss < 11 ? 'gives something away' : 'is a serious mistake'}`)
      }
      add('candidates', ok === ideas.length ? 'right' : ok ? 'partly' : 'missed', `${parts.join('; ')}.`)
    }
  }
  {
    const t = said('reply')
    const first = ideas[0]
    if (!first) add('reply', 'skipped', 'Name a candidate move first, then look for the strongest answer to it.')
    else {
      const after = fenAfter(f.fen, [first.uci])
      const r = (await engine.analyse(after, { nodes: 100_000, multipv: 3, signal })).lines
      if (!r.length) add('reply', 'right', `${first.san} ends the game.`)
      else {
        const top = sanLine(after, [r[0].uci])[0]
        const mine = movesIn(after, t)
        const hit = mine.some((m) => m.uci === r[0].uci)
        const close = mine.some((m) => r.some((l) => l.uci === m.uci && r[0].score - l.score < 30))
        const text = `After ${first.san} the strongest reply is ${top}: ${sanLine(after, r[0].pv, 4).join(' ')}.`
        add('reply', !t ? 'skipped' : hit ? 'right' : close ? 'partly' : 'missed', text)
      }
    }
  }
  {
    // The answer never names the move: finding it stays the user's job until they reveal it.
    const t = said('tactic')
    const hit = f.tactic && best && movesIn(f.fen, t).some((m) => m.uci === best.uci)
    if (!f.tactic) add('tactic', t ? (NONE.test(t) ? 'right' : 'missed') : 'skipped', 'There is no forced win of material here. Improve your position instead.')
    else if (hit) add('tactic', 'right', `Yes: ${f.tactic.san} is ${f.tactic.text}. ${f.tactic.line}`, f.tactic.squares)
    else add('tactic', !t ? 'skipped' : NONE.test(t) ? 'missed' : 'partly', `There is one: look for ${f.tactic.text}.`)
  }
  return out
}
