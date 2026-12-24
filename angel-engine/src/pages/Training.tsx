import { useEffect, useMemo, useRef, useState } from 'react'
import { fenAfter, numbered, sanLine, turnOf } from '../analysis/chess'
import { href } from '../app/router'
import { engine } from '../app/resources'
import { useApp } from '../app/store'
import { Board } from '../components/Board'
import { Bars } from '../components/charts'
import { Head, Stat, when } from '../components/ui'
import type { Exercise, ExerciseTheme } from '../player/records'
import { priorities } from '../player/profile'
import { checkAnswer, queue, THEME_LABEL, THEME_TASK, type AnswerCheck } from '../training/exercises'
import { INTERVALS, mastered } from '../training/schedule'

const themes = Object.keys(THEME_LABEL) as ExerciseTheme[]

export function Training({ arg }: { arg: string }) {
  const { games, exercises, attempts, profile, review } = useApp()
  const [theme, setTheme] = useState<ExerciseTheme | null>(themes.includes(arg as ExerciseTheme) ? (arg as ExerciseTheme) : null)
  const [current, setCurrent] = useState<Exercise | null>(null)
  const weak = useMemo(() => priorities(profile, games), [profile, games])
  const now = Date.now()
  const due = queue(exercises, weak, now, theme)
  const own = exercises.filter((e) => e.source.type === 'game')
  // Keep the exercise on screen while its schedule changes underneath.
  useEffect(() => {
    if (!current && due.length) setCurrent(due[0])
  }, [current, theme, due.length])
  const choose = (t: ExerciseTheme | null) => {
    setTheme(t)
    setCurrent(null)
  }
  const next = () => setCurrent(due.find((e) => e.id !== current?.id) ?? null)
  const later = exercises.filter((e) => e.due > now && (!theme || e.theme === theme)).sort((a, b) => a.due - b.due)

  return (
    <>
      <Head title="Training">
        {own.length ? `${own.length} exercises come from your own games. Missed ones return sooner.` : "Until you have reviewed games, you practise on positions from Angel's own self-play games. Yours replace them as you play."}
      </Head>
      <div className="stack" style={{ marginBottom: 18 }}>
        <div className="seg" role="group" aria-label="Theme">
          <button aria-pressed={theme === null} onClick={() => choose(null)}>For you</button>
          {themes.map((t) => {
            const n = exercises.filter((e) => e.theme === t && e.due <= now).length
            return <button key={t} aria-pressed={theme === t} onClick={() => choose(t)}>{THEME_LABEL[t]}{n > 0 && <span className="faint"> {n}</span>}</button>
          })}
        </div>
      </div>
      {current ? <Solve key={current.id} e={current} next={next} left={due.length} /> : (
        <div className="empty">
          <p>{later.length ? `Nothing is due${theme ? ' in this theme' : ''}. The next exercise returns ${later[0].due - now < 3_600_000 ? 'within the hour' : `on ${when(later[0].due)}`}.`
            : review ? 'Angel is preparing exercises from your last game.' : `No exercises here yet. They appear when your games contain ${theme ? THEME_LABEL[theme].toLowerCase() : 'instructive'} positions.`}</p>
          <a className="btn" href={href('challenge')}>Play a game</a>
        </div>
      )}
      <div className="cols" style={{ marginTop: 28 }}>
        <div className="panel">
          <h2 style={{ marginBottom: 14 }}>Success by theme</h2>
          {attempts.length ? <Bars max={100} rows={themes.filter((t) => profile.training.byTheme[t]).map((t) => {
            const s = profile.training.byTheme[t]
            return { label: THEME_LABEL[t], value: (100 * s.correct) / s.n, text: `${Math.round((100 * s.correct) / s.n)}%`, detail: `${s.correct} of ${s.n} attempts`, muted: s.n < 5 }
          })} /> : <p className="muted">Solve an exercise to start this chart.</p>}
        </div>
        <div className="panel">
          <h2 style={{ marginBottom: 4 }}>Repetition</h2>
          <div className="stats" style={{ border: 0, marginBottom: 0 }}>
            <Stat label="Due now" value={exercises.filter((e) => e.due <= now).length} />
            <Stat label="In rotation" value={exercises.filter((e) => e.attempts > 0 && !mastered(e)).length} />
            <Stat label="Mastered" value={exercises.filter(mastered).length} detail={`reached ${INTERVALS[4] / 86_400_000} days`} />
          </div>
        </div>
      </div>
    </>
  )
}

function Solve({ e, next, left }: { e: Exercise; next: () => void; left: number }) {
  const { record, games } = useApp()
  const [moves, setMoves] = useState<string[]>([])
  const [hints, setHints] = useState(0)
  const [state, setState] = useState<'open' | 'checking' | 'wrong' | 'solved' | 'shown'>('open')
  const [check, setCheck] = useState<AnswerCheck | null>(null)
  const [error, setError] = useState('')
  const [counted, setCounted] = useState(false)
  const began = useRef(Date.now())
  const abort = useRef(new AbortController())
  useEffect(() => {
    abort.current = new AbortController()
    return () => abort.current.abort()
  }, [])
  const fen = useMemo(() => fenAfter(e.fen, moves), [e.fen, moves])
  const mover = turnOf(e.fen)
  const step = Math.floor(moves.length / 2)
  const game = e.source.type === 'game' ? games.find((g) => e.source.type === 'game' && g.id === e.source.gameId) : null

  // Only the first outcome counts; retries are for learning.
  const settle = (ok: boolean) => {
    if (counted) return
    setCounted(true)
    void record(e, ok, hints, Date.now() - began.current)
  }
  const answer = async (uci: string) => {
    const before = fen
    setMoves([...moves, uci])
    setState('checking')
    setError('')
    try {
      const r = await checkAnswer(engine('analysis'), e, step, before, uci, abort.current.signal)
      if (abort.current.signal.aborted) return
      setCheck(r)
      if (!r.correct) {
        settle(false)
        setState('wrong')
      } else if (step + 1 < e.depth && uci === e.line[step * 2] && e.line[step * 2 + 1]) {
        setTimeout(() => { setMoves([...moves, uci, e.line[step * 2 + 1]]); setState('open') }, 350)
      } else {
        settle(true)
        setState('solved')
      }
    } catch (x) {
      if (abort.current.signal.aborted) return
      setMoves(moves)
      setState('open')
      setError(x instanceof Error ? x.message : String(x))
    }
  }
  const done = state === 'solved' || state === 'shown'
  return (
    <div className="play">
      <div className="boardbox">
        <Board fen={fen} side={mover} movable={state === 'open' ? mover : null} onMove={(m) => void answer(m)} lastMove={moves.at(-1) ?? null}
          arrows={state === 'shown' && !moves.length ? [{ from: e.accept[0].slice(0, 2), to: e.accept[0].slice(2, 4) }] : []}
          badge={moves.length && (state === 'wrong' || state === 'solved') ? { sq: moves.at(-1)!.slice(2, 4), glyph: state === 'wrong' ? '✕' : '✓', tone: state === 'wrong' ? 'blunder' : 'best' } : null} />
      </div>
      <div className="side">
        <div className="panel stack" aria-live="polite">
          <div>
            <p className="small muted">{THEME_LABEL[e.theme]}{e.depth > 1 ? `, ${e.depth} moves` : ''}</p>
            <h2>{THEME_TASK[e.theme]}</h2>
            <p className="muted">{mover === 'w' ? 'White' : 'Black'} to move.{e.depth > 1 && state === 'open' && step > 0 ? ` Good so far, move ${step + 1} of ${e.depth}.` : ''}</p>
          </div>
          {state === 'checking' && <p><span className="pulse" />Checking with the engine…</p>}
          {state === 'wrong' && check && (
            <div className="stack tight">
              <p><b className="t-mistake">Not this one.</b> {check.note}</p>
              {check.refutation.length > 0 && <p className="muted small">It runs into {numbered(fen, check.refutation)}</p>}
            </div>
          )}
          {state === 'solved' && <p><b className="t-best">Correct.</b> {check?.note}</p>}
          {done && <p>{e.explanation}</p>}
          {!done && hints > 0 && <ul className="stack tight">{e.hints.slice(0, hints).map((h) => <li className="reason" key={h}>{h}</li>)}</ul>}
          {error && <div className="note error">{error}</div>}
          <div className="row">
            {state === 'wrong' && <button className="btn primary" onClick={() => { setMoves(moves.slice(0, step * 2)); setState('open'); setCheck(null) }}>Try again</button>}
            {state === 'open' && hints < e.hints.length && <button className="btn" onClick={() => setHints(hints + 1)}>Hint</button>}
            {(state === 'open' || state === 'wrong') && <button className="btn quiet" onClick={() => { settle(false); setMoves([]); setState('shown') }}>Show solution</button>}
            {done && <button className="btn primary" onClick={next} disabled={left < 1}>Next exercise</button>}
            {done && <button className="btn" onClick={() => { setMoves([]); setState('open'); setCheck(null) }}>Retry</button>}
            {!done && state !== 'checking' && <button className="btn quiet" onClick={next}>Skip</button>}
          </div>
        </div>
        <p className="small muted">
          {game ? <>From your game of {when(game.date)} against {game.opponent.name}. <a className="link" href={href('analysis', game.id)}>Open the game</a></> : "From one of Angel's self-play games."}
          {' '}{e.attempts > 0 && `Solved ${e.solved} of ${e.attempts} times. `}
          {done && <a className="link" href={href('analysis', `fen:${e.fen}`)}>Analyse this position</a>}
        </p>
        {state === 'shown' && <p className="small faint">Solution: {numbered(e.fen, sanLine(e.fen, e.line))}</p>}
      </div>
    </div>
  )
}
