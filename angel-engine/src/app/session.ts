/** A game in progress against Angel, shared by Challenge and Coach. Survives a page refresh. */
import { Chess, DEFAULT_POSITION } from 'chess.js'
import { create } from 'zustand'
import { fenAfter, gameEnd, material, other, play, positions, turnOf } from '../analysis/chess'
import { CLASSES } from '../analysis/judge'
import { toPgn, treeFrom } from '../analysis/tree'
import { reviewMove, type MoveReview } from '../coach/review'
import { assess, gatherFacts, type Answers, type Feedback, type PositionFacts } from '../coach/socratic'
import { chooseMove, liveModel, noiseFor, type Decision, type OpponentSettings } from '../engine/adaptive/choose'
import { LEVELS } from '../engine/adaptive/levels'
import { PERSONALITIES } from '../engine/adaptive/style'
import { loadBook } from '../engine/opening/book'
import type { Side } from '../engine/types'
import type { GameRecord } from '../player/records'
import { engine, resources } from './resources'
import { database, uid, useApp } from './store'

export type Mode = 'challenge' | 'coach'
interface Saved {
  id: string
  date: number
  start: string
  moves: string[]
  userSide: Side
  settings: OpponentSettings
  decisions: Decision[]
  evals: Record<number, number>
  reviews: Record<number, MoveReview>
  assisted: boolean
  over: { score: 1 | 0.5 | 0; reason: string } | null
  paused: MoveReview | null
}
interface Session extends Partial<Omit<Saved, 'paused'>> {
  mode: Mode
  loaded: boolean
  active: boolean
  thinking: boolean
  depth: number
  error: string
  // Coach
  judging: boolean
  /** Set when the coach has paused the game after a weak move. */
  paused: MoveReview | null
  revealed: boolean
  facts: PositionFacts | null
  feedback: Feedback[] | null
  assessing: boolean
}
interface SessionActions {
  restore(): Promise<void>
  /** After an import or reset: drop the game in memory and load what is stored now. */
  reloadFromStorage(): Promise<void>
  begin(side: Side | 'random', settings: OpponentSettings, start?: string): void
  move(uci: string): void
  resign(): void
  offerDraw(): string
  takeBack(): void
  abandon(): void
  retryThinking(): void
  // Coach
  goOn(): void
  reveal(): void
  think(a: Answers): Promise<void>
}
export type SessionStore = Session & SessionActions

const blank = { active: false, thinking: false, depth: 0, error: '', judging: false, paused: null, revealed: false, facts: null, feedback: null, assessing: false }

function make(mode: Mode) {
  let abort = new AbortController()
  let restoring = false
  return create<SessionStore>((set, get) => {
    const key = `session:${mode}`
    const save = () => {
      const s = get()
      if (!s.active) return void database().delete('kv', key)
      const v: Saved = {
        id: s.id!, date: s.date!, start: s.start!, moves: s.moves!, userSide: s.userSide!, settings: s.settings!, decisions: s.decisions!,
        evals: s.evals!, reviews: s.reviews!, assisted: s.assisted!, over: s.over!, paused: s.paused,
      }
      void database().put('kv', v, key)
    }
    const fen = () => fenAfter(get().start!, get().moves!)
    const fresh = () => {
      abort.abort()
      abort = new AbortController()
      return abort.signal
    }

    const finish = async (score: 1 | 0.5 | 0, reason: string) => {
      const s = get()
      set({ over: { score, reason }, thinking: false, paused: null })
      save()
      if (s.moves!.length < 2) return
      const fens = positions(s.start!, s.moves!)
      const opening = s.start === DEFAULT_POSITION ? (await loadBook().catch(() => null))?.identify(fens.slice(1)) ?? null : null
      const lvl = LEVELS[s.settings!.level - 1]
      const name = `Angel (${PERSONALITIES[s.settings!.personality].name}, level ${lvl.level})`
      const white = s.userSide === 'w'
      const result = score === 0.5 ? '1/2-1/2' : (score === 1) === white ? '1-0' : '0-1'
      const d = new Date(s.date!)
      const headers = {
        Event: mode === 'coach' ? 'Coached game' : 'Challenge', Date: `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`,
        White: white ? 'You' : name, Black: white ? name : 'You', Result: result, ...(opening ? { ECO: opening.eco, Opening: opening.name } : {}), Termination: reason,
      }
      const g: GameRecord = {
        id: s.id!, date: s.date!, mode, userSide: s.userSide!, score, reason, start: s.start!, moves: s.moves!, finalFen: fens.at(-1)!,
        pgn: toPgn(treeFrom(s.start!, s.moves!, headers)), opening: opening && { eco: opening.eco, name: opening.name },
        opponent: { name, level: lvl.level, personality: s.settings!.personality, adapted: s.settings!.adapt && s.settings!.personality === 'adaptive' },
        assisted: s.assisted!, reviews: null, evals: s.moves!.map((_, i) => s.evals![i] ?? 0), decisions: s.decisions!,
      }
      await useApp.getState().saveGame(g)
      if (useApp.getState().settings.autoReview) useApp.getState().requestReview(g.id)
    }

    const checkEnd = (): boolean => {
      const s = get()
      // Replay the game so that repetition is seen.
      const c = new Chess(s.start)
      s.moves!.forEach((m) => play(c, m))
      const e = gameEnd(c)
      if (!e.over) return false
      const white = e.result!
      void finish((s.userSide === 'w' ? white : 1 - white) as 1 | 0.5 | 0, e.reason)
      return true
    }

    const reply = async () => {
      const s = get()
      if (!s.active || s.over || turnOf(fen()) === s.userSide) return
      const signal = fresh()
      set({ thinking: true, depth: 0, error: '' })
      const began = performance.now()
      try {
        const last = s.decisions!.at(-1)
        const d = await chooseMove(engine('play'), {
          start: s.start!, moves: s.moves!, settings: s.settings!, profile: useApp.getState().profile, live: liveModel(s.decisions!),
          seed: s.date! % 2147483647, previousScore: last && last.source === 'search' && last.ply === s.moves!.length - 2 ? last.score : null,
          book: await loadBook().catch(() => null), signal, onThinking: (depth) => !signal.aborted && set({ depth }),
        })
        // A short pause keeps instant replies from feeling like a glitch.
        await new Promise((r) => setTimeout(r, Math.max(0, 350 - (performance.now() - began))))
        if (signal.aborted || get().id !== s.id) return
        const ply = s.moves!.length
        set({
          moves: [...s.moves!, d.uci], decisions: [...s.decisions!, d], thinking: false,
          evals: { ...s.evals, [ply]: s.userSide === 'w' ? -d.score : d.score }, facts: null, feedback: null,
        })
        save()
        if (!checkEnd()) void prepare()
      } catch (e) {
        if (signal.aborted) return
        set({ thinking: false, error: e instanceof Error ? e.message : String(e) })
      }
    }

    /** Coach: study the position while the user is thinking. */
    const prepare = async () => {
      if (mode !== 'coach') return
      const s = get()
      if (!s.active || s.over || turnOf(fen()) !== s.userSide) return
      const signal = abort.signal
      const at = fen()
      try {
        const facts = await gatherFacts(engine('analysis'), at, resources().coachNodes, signal)
        if (!signal.aborted && fen() === at) set({ facts })
      } catch (e) {
        if (!signal.aborted) set({ error: e instanceof Error ? e.message : String(e) })
      }
    }

    const judgeMove = async (uci: string, before: string, ply: number) => {
      const signal = fresh()
      set({ judging: true, error: '' })
      try {
        const e = engine('analysis')
        const nodes = resources().coachNodes
        const known = get().facts?.fen === before ? get().facts : null
        const a = known?.analysis ?? (await e.analyse(before, { nodes, multipv: 4, signal }))
        const after = fenAfter(before, [uci])
        const over = gameEnd(new Chess(after)).over
        const b = over ? null : await e.analyse(after, { nodes, multipv: 1, signal })
        const r = await reviewMove(e, ply, { ...a, fen: before }, uci, b, signal, { before: known?.insight })
        if (signal.aborted) return
        const s = get()
        const white = s.userSide === 'w' ? r.playedScore : -r.playedScore
        set({ judging: false, reviews: { ...s.reviews, [ply]: r }, evals: { ...s.evals, [ply]: white } })
        save()
        if (checkEnd()) return
        if (CLASSES.indexOf(r.klass) >= CLASSES.indexOf(useApp.getState().settings.coachStop)) {
          set({ paused: r, revealed: false })
          save()
        } else void reply()
      } catch (e) {
        if (signal.aborted) return
        // Coaching must never block the game.
        set({ judging: false, error: e instanceof Error ? e.message : String(e) })
        if (!checkEnd()) void reply()
      }
    }

    return {
      mode, loaded: false, ...blank,
      async restore() {
        if (get().loaded || restoring) return
        restoring = true
        const v = (await database().get('kv', key)) as Saved | undefined
        set({ loaded: true, ...(v ? { ...v, active: true } : {}) })
        if (v && !v.over) {
          const ply = v.moves.length - 1
          if (turnOf(fen()) === v.userSide) void prepare()
          // A coached move that was still being judged when the page closed.
          else if (mode === 'coach' && ply >= 0 && !v.reviews[ply]) void judgeMove(v.moves[ply], fenAfter(v.start, v.moves.slice(0, ply)), ply)
          else if (!v.paused) void reply()
        }
      },
      async reloadFromStorage() {
        fresh()
        restoring = false
        set({ ...blank, loaded: false, over: null })
        await get().restore()
      },
      begin(side, settings, start = DEFAULT_POSITION) {
        fresh()
        const date = Date.now()
        const userSide: Side = side === 'random' ? (noiseFor(date % 2147483647, 0, 'side') > 0 ? 'w' : 'b') : side
        set({ ...blank, loaded: true, active: true, id: uid(), date, start, moves: [], userSide, settings, decisions: [], evals: {}, reviews: {}, assisted: mode === 'coach', over: null })
        save()
        void engine('play').newGame().catch(() => {})
        if (turnOf(start) !== userSide) void reply()
        else void prepare()
      },
      move(uci) {
        const s = get()
        if (!s.active || s.over || s.thinking || s.judging || s.paused || turnOf(fen()) !== s.userSide) return
        const before = fen()
        if (!play(new Chess(before), uci)) return
        const ply = s.moves!.length
        set({ moves: [...s.moves!, uci] })
        save()
        if (mode === 'coach') void judgeMove(uci, before, ply)
        else if (!checkEnd()) void reply()
      },
      resign() {
        fresh()
        void finish(0, 'resignation')
      },
      offerDraw() {
        const s = get()
        const last = s.decisions?.at(-1)
        const level = last && last.score <= 20
        const quiet = s.moves!.length >= 40 || Math.abs(material(fen(), 'w')) === 0 && fen().split(' ')[0].replace(/[^a-z]/gi, '').length <= 10
        if (level && quiet) {
          fresh()
          void finish(0.5, 'draw agreed')
          return ''
        }
        return level ? 'Angel wants to play on: it is too early for a draw.' : 'Angel declines: it prefers its position.'
      },
      takeBack() {
        const s = get()
        if (!s.moves?.length || s.over) return
        fresh()
        // Back to the user's previous decision.
        let n = s.moves.length - 1
        while (n > 0 && turnOf(fenAfter(s.start!, s.moves.slice(0, n))) !== s.userSide) n--
        if (turnOf(fenAfter(s.start!, s.moves.slice(0, n))) !== s.userSide) return
        const keep = <T,>(o: Record<number, T>) => Object.fromEntries(Object.entries(o).filter(([k]) => Number(k) < n)) as Record<number, T>
        set({
          moves: s.moves.slice(0, n), decisions: s.decisions!.filter((d) => d.ply < n), evals: keep(s.evals!), reviews: keep(s.reviews!),
          assisted: true, thinking: false, judging: false, paused: null, revealed: false, feedback: null, error: '',
        })
        save()
        if (get().facts?.fen !== fen()) {
          set({ facts: null })
          void prepare()
        }
      },
      abandon() {
        fresh()
        set({ ...blank, moves: undefined, over: null })
        save()
      },
      retryThinking() {
        if (turnOf(fen()) === get().userSide) void prepare()
        else void reply()
      },
      goOn() {
        set({ paused: null, revealed: false })
        save()
        if (!checkEnd()) void reply()
      },
      reveal() {
        set({ revealed: true })
      },
      async think(a) {
        const f = get().facts
        if (!f) return
        const signal = abort.signal
        set({ assessing: true })
        try {
          const feedback = await assess(engine('analysis'), f, a, signal)
          if (!signal.aborted && get().facts === f) set({ feedback })
        } catch (e) {
          if (!signal.aborted) set({ error: e instanceof Error ? e.message : String(e) })
        } finally {
          set({ assessing: false })
        }
      },
    }
  })
}

export const useChallenge = make('challenge')
export const useCoach = make('coach')
/** Side to orient the board to. */
export const viewSide = (s: Pick<Session, 'userSide'>, flipped: boolean): Side => (flipped ? other(s.userSide ?? 'w') : (s.userSide ?? 'w'))
