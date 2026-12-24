/**
 * The player model. A pure function of recorded games and training attempts, so it can always be
 * rebuilt. Measured values carry their sample size; anything inferred is marked as an estimate.
 */
import { sanLine } from '../analysis/chess'
import { accuracyOf, mean, type MoveClass, CLASSES } from '../analysis/judge'
import type { MoveReview } from '../coach/review'
import { TERRAIN_LABEL, type GamePhase, type Terrain } from '../coach/terrain'
import { family } from '../engine/opening/book'
import type { MotifKind, Side } from '../engine/types'
import type { Attempt, GameRecord } from './records'
import { LEVELS } from '../engine/adaptive/levels'

export interface Stat {
  value: number
  n: number
  /** Whether the sample is large enough to draw conclusions from. */
  reliable: boolean
}
/** The adaptive opponent and the position types look at this many recent games, not at old habits. */
export const RECENT = 30
export const MIN = { terrain: 25, motif: 4, opening: 3, style: 5, rating: 3, trend: 6 } as const

export interface MotifStat { kind: MotifKind; chances: number; found: number; allowed: number; recent: { chances: number; found: number } }
export interface OpeningStat { key: string; name: string; eco: string; side: Side; games: number; score: number | null; decided: number; accuracy: Stat }
export interface RepeatedMistake { fen: string; uci: string; san: string; bestSan: string; count: number; loss: number; opening: string }
export interface GamePoint { id: string; date: number; accuracy: number; blunders: number; moves: number; score: number | null; estimate: number | null }

export interface Profile {
  games: number
  reviewed: number
  record: { win: number; draw: number; loss: number }
  recordBySide: Record<Side, { win: number; draw: number; loss: number }>
  accuracy: Stat
  /** Average win probability lost per move, percentage points. */
  avgLoss: Stat
  classes: Record<MoveClass, number>
  /** Per 100 moves. */
  blunderRate: Stat
  phases: Record<GamePhase, Stat>
  terrain: Record<Terrain, Stat & { blunders: number }>
  motifs: MotifStat[]
  /** Share of tactical chances taken: whole history and the last ten games. */
  tactics: Stat
  tacticsRecent: Stat
  openings: OpeningStat[]
  firstMoves: { as: 'White' | 'against 1.e4' | 'against 1.d4'; moves: { san: string; n: number }[] }[]
  repeated: RepeatedMistake[]
  style: {
    /** 0 defensive .. 100 attacking. Estimate from king pressure exerted minus allowed. */
    aggression: Stat
    /** Even exchanges the user starts, per 40 moves. */
    trades: Stat
    /** Moves that give up material without losing evaluation, per 100 moves. */
    sacrifices: Stat
    /** Average ply at which the user castles. */
    castling: Stat
  }
  series: GamePoint[]
  /** Estimate; null until enough unassisted games have been reviewed. */
  strength: { value: number; low: number; high: number; games: number } | null
  training: { attempts: number; correct: number; byTheme: Record<string, { n: number; correct: number }> }
}

const stat = (v: number[], min: number): Stat => ({ value: mean(v), n: v.length, reliable: v.length >= min })
const ratio = (hit: number, n: number, min: number): Stat => ({ value: n ? hit / n : 0, n, reliable: n >= min })

/**
 * Performance on Angel's own scale from the average win probability lost per move. The curve was
 * fitted to calibration games between Angel's levels (docs/CALIBRATION.md), so it inherits that
 * scale's arbitrary anchor and is not a FIDE or online rating.
 */
export const strengthFromLoss = (avgLoss: number) => Math.max(400, Math.min(2800, 2750 - 640 * Math.log(1 + Math.max(0, avgLoss) * 1.15)))

/** Estimate for one game: play quality, blended with the result against a rated opponent. */
export function gameEstimate(g: GameRecord, avgLoss: number): number {
  const q = strengthFromLoss(avgLoss)
  const opp = g.opponent.level ? LEVELS[g.opponent.level - 1]?.rating : null
  if (!opp || g.score === null) return q
  const perf = opp + (g.score - 0.5) * 600
  return 0.65 * q + 0.35 * perf
}

export const userMoves = (g: GameRecord): MoveReview[] => (g.reviews ?? []).filter((r) => r.side === g.userSide)

export function buildProfile(all: GameRecord[], attempts: Attempt[]): Profile {
  const games = all.filter((g) => g.moves.length >= 2).sort((a, b) => a.date - b.date)
  const reviewed = games.filter((g) => g.reviews && userMoves(g).length)
  const moves = reviewed.flatMap(userMoves)
  const thought = moves.filter((m) => !m.forced)
  const empty = () => ({ win: 0, draw: 0, loss: 0 })
  const record = empty()
  const recordBySide = { w: empty(), b: empty() }
  for (const g of games) {
    if (g.score === null) continue
    const k = g.score === 1 ? 'win' : g.score === 0 ? 'loss' : 'draw'
    record[k]++
    recordBySide[g.userSide][k]++
  }
  const classes = Object.fromEntries(CLASSES.map((c) => [c, moves.filter((m) => m.klass === c).length])) as Record<MoveClass, number>

  const lately = reviewed.slice(-RECENT).flatMap(userMoves).filter((m) => !m.forced)
  const terrain = Object.fromEntries(
    (Object.keys(TERRAIN_LABEL) as Terrain[]).map((t) => {
      const v = lately.filter((m) => m.terrain.includes(t))
      return [t, { ...stat(v.map((m) => m.loss), MIN.terrain), blunders: v.filter((m) => m.klass === 'blunder').length }]
    }),
  ) as Profile['terrain']
  const phase = (p: GamePhase) => stat(thought.filter((m) => m.phase === p).map((m) => accuracyOf(m.loss)), MIN.terrain)

  // Tactics: a chance exists when the best move wins material or mates through a motif.
  const recentIds = new Set(reviewed.slice(-10).map((g) => g.id))
  const mm = new Map<MotifKind, MotifStat>()
  const motif = (k: MotifKind) => {
    let s = mm.get(k)
    if (!s) mm.set(k, (s = { kind: k, chances: 0, found: 0, allowed: 0, recent: { chances: 0, found: 0 } }))
    return s
  }
  for (const g of reviewed) {
    for (const m of userMoves(g)) {
      if (m.chance && !m.forced) {
        const s = motif(m.chance)
        s.chances++
        if (m.chanceTaken) s.found++
        if (recentIds.has(g.id)) {
          s.recent.chances++
          if (m.chanceTaken) s.recent.found++
        }
      }
      if (m.allowed) motif(m.allowed).allowed++
    }
  }
  const motifs = [...mm.values()].sort((a, b) => b.chances - b.found + b.allowed - (a.chances - a.found + a.allowed))
  const sum = (f: (m: MotifStat) => number) => motifs.reduce((a, m) => a + f(m), 0)

  // Openings are grouped by family and by the colour the user had.
  const om = new Map<string, GameRecord[]>()
  for (const g of games) {
    if (!g.opening) continue
    const k = `${family(g.opening.name)}|${g.userSide}`
    om.set(k, [...(om.get(k) ?? []), g])
  }
  const openings = [...om].map(([key, gs]): OpeningStat => {
    const decided = gs.filter((g) => g.score !== null)
    return {
      key, name: family(gs[0].opening!.name), eco: gs[0].opening!.eco, side: gs[0].userSide, games: gs.length,
      decided: decided.length, score: decided.length ? mean(decided.map((g) => g.score!)) : null,
      accuracy: stat(gs.flatMap(userMoves).filter((m) => m.ply < 20 && !m.forced).map((m) => accuracyOf(m.loss)), 10),
    }
  }).sort((a, b) => b.games - a.games)

  const standard = games.filter((g) => g.start.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w'))
  const tally = (gs: GameRecord[], ply: number) => {
    const c = new Map<string, number>()
    for (const g of gs) {
      const m = sanLine(g.start, g.moves.slice(0, ply + 1))[ply]
      if (m) c.set(m, (c.get(m) ?? 0) + 1)
    }
    return [...c].map(([san, n]) => ({ san, n })).sort((a, b) => b.n - a.n)
  }
  const black = standard.filter((g) => g.userSide === 'b')
  const firstMoves: Profile['firstMoves'] = [
    { as: 'White', moves: tally(standard.filter((g) => g.userSide === 'w'), 0) },
    { as: 'against 1.e4', moves: tally(black.filter((g) => g.moves[0] === 'e2e4'), 1) },
    { as: 'against 1.d4', moves: tally(black.filter((g) => g.moves[0] === 'd2d4'), 1) },
  ]

  const rep = new Map<string, RepeatedMistake>()
  for (const g of reviewed) {
    // Once per game: a repetition within one game is not a habit.
    const here = new Set<string>()
    for (const m of userMoves(g)) {
      if (m.ply >= 24 || m.loss < 5) continue
      const k = `${m.fen.split(' ').slice(0, 4).join(' ')}|${m.uci}`
      if (here.has(k)) continue
      here.add(k)
      const r = rep.get(k)
      if (r) r.count++
      else rep.set(k, { fen: m.fen, uci: m.uci, san: m.san, bestSan: m.bestSan, count: 1, loss: m.loss, opening: g.opening?.name ?? 'Unnamed opening' })
    }
  }

  const perGame = (f: (g: GameRecord, m: MoveReview[]) => number | null) =>
    stat(reviewed.map((g) => f(g, userMoves(g))).filter((v): v is number => v !== null), MIN.style)
  const style: Profile['style'] = {
    aggression: perGame((_, m) => {
      const mid = m.filter((x) => x.phase !== 'endgame')
      if (mid.length < 8) return null
      return Math.max(0, Math.min(100, 50 + 5 * mean(mid.map((x) => x.pressure[1] - x.pressure[0]))))
    }),
    trades: perGame((_, m) => (m.length < 10 ? null : (40 * m.filter((x) => isEvenTrade(x)).length) / m.length)),
    sacrifices: perGame((_, m) => (m.length < 10 ? null : (100 * m.filter((x) => isSacrifice(x)).length) / m.length)),
    castling: perGame((_, m) => m.find((x) => x.san.startsWith('O-O'))?.ply ?? null),
  }

  const series = reviewed.map((g): GamePoint => {
    const m = userMoves(g)
    const t = m.filter((x) => !x.forced)
    return {
      id: g.id, date: g.date, moves: m.length, score: g.score, accuracy: mean(t.map((x) => accuracyOf(x.loss))),
      blunders: m.filter((x) => x.klass === 'blunder').length,
      estimate: t.length >= 12 && !g.assisted ? gameEstimate(g, mean(t.map((x) => x.loss))) : null,
    }
  })
  const est = series.filter((s) => s.estimate !== null && s.moves >= 12).slice(-20).map((s) => s.estimate!)
  let strength: Profile['strength'] = null
  if (est.length >= MIN.rating) {
    const v = mean(est)
    const sd = Math.sqrt(mean(est.map((e) => (e - v) ** 2)))
    const half = Math.max(60, (1.96 * Math.max(sd, 150)) / Math.sqrt(est.length))
    strength = { value: Math.round(v), low: Math.round(v - half), high: Math.round(v + half), games: est.length }
  }

  const byTheme: Profile['training']['byTheme'] = {}
  for (const a of attempts) {
    const t = (byTheme[a.theme] ??= { n: 0, correct: 0 })
    t.n++
    if (a.correct) t.correct++
  }
  return {
    games: games.length, reviewed: reviewed.length, record, recordBySide,
    accuracy: stat(thought.map((m) => accuracyOf(m.loss)), 20),
    avgLoss: stat(thought.map((m) => m.loss), 20),
    classes,
    blunderRate: { ...ratio(100 * classes.blunder, moves.length, 40) },
    phases: { opening: phase('opening'), middlegame: phase('middlegame'), endgame: phase('endgame') },
    terrain, motifs,
    tactics: ratio(sum((m) => m.found), sum((m) => m.chances), 8),
    tacticsRecent: ratio(sum((m) => m.recent.found), sum((m) => m.recent.chances), 8),
    openings, firstMoves,
    repeated: [...rep.values()].filter((r) => r.count >= 2).sort((a, b) => b.count * b.loss - a.count * a.loss),
    style, series, strength,
    training: { attempts: attempts.length, correct: attempts.filter((a) => a.correct).length, byTheme },
  }
}

const VAL: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 }
function capturedValue(m: MoveReview): number | null {
  if (!m.san.includes('x')) return null
  return VAL[squareOf(m.fen, m.uci.slice(2, 4))?.toLowerCase() ?? 'p'] ?? 1
}
export function squareOf(fen: string, sq: string): string | null {
  const row = fen.split(' ')[0].split('/')[8 - Number(sq[1])]
  let f = 'abcdefgh'.indexOf(sq[0])
  for (const ch of row) {
    if (/\d/.test(ch)) f -= Number(ch)
    else if (f-- === 0) return ch
    if (f < 0) return null
  }
  return null
}
function isEvenTrade(m: MoveReview) {
  const v = capturedValue(m)
  const own = VAL[squareOf(m.fen, m.uci.slice(0, 2))?.toLowerCase() ?? ''] ?? 0
  return v !== null && v >= 3 && v === own && m.loss < 6
}
/** Gives a piece for clearly less, and the engine agrees it is sound. */
function isSacrifice(m: MoveReview) {
  const own = VAL[squareOf(m.fen, m.uci.slice(0, 2))?.toLowerCase() ?? ''] ?? 0
  const got = capturedValue(m) ?? 0
  const lands = m.uci.slice(2, 4)
  return own - got >= 2 && m.loss < 2.5 && m.replyLine[0]?.includes(`x${lands}`) === true
}

export interface Weakness {
  id: string
  label: string
  detail: string
  /** Bigger is more urgent. */
  weight: number
  theme: import('./records').ExerciseTheme
  motif?: MotifKind
  terrain?: Terrain
}
/** Current priorities, only from samples large enough to support them. */
export function weaknesses(p: Profile): Weakness[] {
  const out: Weakness[] = []
  for (const m of p.motifs) {
    const missed = m.chances - m.found
    if (m.chances >= MIN.motif && missed / m.chances >= 0.35) {
      out.push({
        id: `miss-${m.kind}`, label: `Missing ${MOTIF_NOUN[m.kind]}`, weight: (missed / m.chances) * Math.min(3, Math.sqrt(missed)),
        detail: `${missed} of ${m.chances} chances missed`, theme: m.kind === 'mate' || m.kind === 'back_rank' ? 'calculation' : 'tactics', motif: m.kind,
      })
    }
    if (m.allowed >= MIN.motif) {
      out.push({
        id: `allow-${m.kind}`, label: m.kind === 'hanging' ? 'Leaving pieces undefended' : `Allowing ${MOTIF_NOUN[m.kind]}`, weight: 0.5 * Math.min(3, Math.sqrt(m.allowed)),
        detail: `happened ${m.allowed} times`, theme: 'threats', motif: m.kind,
      })
    }
  }
  const THEME: Partial<Record<Terrain, Weakness['theme']>> = {
    under_attack: 'defense', worse: 'defense', closed: 'positional', open: 'strategy', attacking: 'tactics', tactical: 'calculation',
    queenless: 'strategy', endgame: 'endgame', better: 'strategy',
  }
  if (p.avgLoss.reliable) {
    for (const [k, t] of Object.entries(p.terrain) as [Terrain, Profile['terrain'][Terrain]][]) {
      const excess = t.value - p.avgLoss.value
      if (t.reliable && excess >= 0.8) {
        out.push({
          id: `terrain-${k}`, label: TERRAIN_LABEL[k], weight: Math.min(2.5, excess / 1.5), theme: THEME[k]!, terrain: k,
          detail: `${t.value.toFixed(1)}% lost per move here, ${p.avgLoss.value.toFixed(1)}% overall (${t.n} moves)`,
        })
      }
    }
  }
  if (p.repeated.length) {
    const r = p.repeated[0]
    out.push({ id: 'opening-repeat', label: 'Repeating an opening mistake', weight: Math.min(2.5, 0.6 * r.count), theme: 'opening', detail: `${r.san} played ${r.count} times in the ${r.opening}` })
  }
  return out.sort((a, b) => b.weight - a.weight)
}
/** Weak areas of the past (first half of the games) that the recent half no longer shows. */
export function resolved(games: GameRecord[]): Weakness[] {
  const done = games.filter((g) => g.reviews).sort((a, b) => a.date - b.date)
  if (done.length < MIN.trend * 2) return []
  const half = Math.floor(done.length / 2)
  const past = weaknesses(buildProfile(done.slice(0, half), []))
  const nowP = buildProfile(done.slice(half), [])
  const now = new Set(weaknesses(nowP).map((w) => w.id))
  // Absence only counts when the recent games offered enough evidence.
  return past.filter((w) => !now.has(w.id) && (w.terrain ? nowP.terrain[w.terrain].reliable : w.motif && w.id.startsWith('miss-') ? (nowP.motifs.find((m) => m.kind === w.motif)?.chances ?? 0) >= MIN.motif : true))
}
/** What is worth working on now: priorities of the whole record minus what recent games disprove. */
export function priorities(p: Profile, games: GameRecord[]): Weakness[] {
  const gone = new Set(resolved(games).map((w) => w.id))
  return weaknesses(p).filter((w) => !gone.has(w.id))
}
export const MOTIF_NOUN: Record<MotifKind, string> = {
  mate: 'mates', back_rank: 'back-rank mates', promotion: 'promotions', hanging: 'undefended pieces', wins_exchange: 'favourable exchanges',
  double_check: 'double checks', fork: 'forks', pin: 'pins', skewer: 'skewers', discovered_attack: 'discovered attacks',
  discovered_check: 'discovered checks', removes_defender: 'removals of a defender', double_attack: 'double attacks', trapped: 'trapped pieces',
}
