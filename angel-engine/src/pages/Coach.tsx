import { useState } from 'react'
import { useCoach } from '../app/session'
import { go } from '../app/router'
import { Board, type Arrow } from '../components/Board'
import { GameBoard, useGameView } from '../components/GameBoard'
import { NewGame } from '../components/NewGame'
import { Head, MoveList, Reasons, scoreWord, Verdict } from '../components/ui'
import { QUESTIONS, type Answers, type Feedback, type Verdict as V } from '../coach/socratic'
import { START_FEN } from '../engine/opening/book'
import type { MoveReview } from '../coach/review'

export function Coach() {
  const s = useCoach()
  if (!s.active) {
    return (
      <>
        <Head title="Coach">Play a game with a coach beside you. Angel judges each of your moves, stops when something went wrong, and asks before it tells.</Head>
        <div className="play">
          <div className="boardbox"><Board fen={START_FEN} /></div>
          <div className="side"><NewGame begin={s.begin} verb="Start coached game" /></div>
        </div>
      </>
    )
  }
  return <Lesson />
}

function Lesson() {
  const s = useCoach()
  const view = useGameView(s)
  const [focus, setFocus] = useState<string[]>([])
  const shown: MoveReview | undefined = s.paused ?? (view.at > 0 ? s.reviews![view.at - 1] ?? s.reviews![view.at - 2] : undefined)
  const reveal = s.paused ? s.revealed : true
  const viewing = shown && view.at === shown.ply + 1
  const arrows: Arrow[] = viewing && reveal && shown.uci !== shown.bestUci ? [{ from: shown.bestUci.slice(0, 2), to: shown.bestUci.slice(2, 4) }] : []
  const marks = viewing && shown.reasons.length ? shown.reasons.flatMap((r) => (r.kind === 'missed_tactic' && !reveal ? [] : r.squares)) : focus
  const evalScore = view.at ? s.evals![view.at - 1] ?? null : 20
  const myTurn = !s.over && !s.thinking && !s.judging && !s.paused && view.live
  return (
    <>
      <Head title={s.over ? `You ${scoreWord(s.over.score).toLowerCase()}` : 'Coach'} actions={s.over ? (
        <>
          <button className="btn" onClick={() => go('analysis', s.id!)}>Analyse game</button>
          <button className="btn primary" onClick={s.abandon}>New game</button>
        </>
      ) : undefined}>
        {s.over ? `By ${s.over.reason}. Coached games teach your profile but do not count toward your strength estimate.` : `Level ${s.settings!.level}. Take your time; nothing here is on a clock.`}
      </Head>
      <div className="play">
        <GameBoard s={s} view={view} evalScore={evalScore} arrows={arrows} marks={marks} />
        <div className="side">
          {s.error && <div className="note error row between"><span>{s.error}</span><button className="btn" onClick={s.retryThinking}>Try again</button></div>}
          <div className="panel" aria-live="polite">
            {s.judging ? <p><span className="pulse" />Looking at your move…</p>
              : s.paused ? <Paused r={s.paused} />
              : shown ? (
                <section className="stack">
                  <Verdict klass={shown.klass} san={shown.san} loss={shown.loss} />
                  {shown.reasons.length > 0 ? <Reasons reasons={shown.reasons} />
                    : shown.uci !== shown.bestUci && shown.loss >= 0.8 ? <p className="muted">Angel slightly prefers {shown.bestSan}: {shown.bestLine.slice(0, 5).join(' ')}</p>
                    : shown.chance && shown.chanceTaken ? <p>You found the tactic. {shown.bestLine.slice(0, 5).join(' ')}</p> : null}
                </section>
              ) : <p className="muted">Make a move and Angel will tell you how it holds up.</p>}
          </div>
          {!s.over && !s.paused && <Think key={s.facts?.fen ?? 'none'} ready={!!s.facts && myTurn} busy={s.assessing} feedback={s.feedback} onAsk={(a) => void s.think(a)} onFocus={setFocus} thinking={s.thinking || s.judging} />}
          <div className="panel">
            <section><MoveList sans={view.sans} start={s.start!.split(' ')[1] === 'b' ? 1 : 0} current={view.at} onPick={view.setAt} reviews={s.reviews} /></section>
            {!s.over && (
              <section className="row">
                <button className="btn" onClick={s.takeBack} disabled={(s.moves?.length ?? 0) < (s.userSide === 'w' ? 1 : 2)}>Take back</button>
                <button className="btn quiet" onClick={s.resign}>End game</button>
              </section>
            )}
          </div>
        </div>
      </div>
    </>
  )
}

/** After a weak move: the damage first, the solution only on request. */
function Paused({ r }: { r: MoveReview }) {
  const { revealed, reveal, takeBack, goOn } = useCoach()
  const hidden = r.reasons.filter((x) => x.kind.startsWith('missed'))
  const open = r.reasons.filter((x) => !x.kind.startsWith('missed') && x.kind !== 'none')
  const question = hidden.length && !open.length ? 'There was something better for you in this position. Which of your moves were forcing?'
    : open.some((x) => x.kind === 'hung_piece' || x.kind === 'allowed_tactic' || x.kind === 'loses_material' || x.kind === 'allowed_mate')
      ? 'What will your opponent play now? Look for checks, captures and threats against the marked squares.'
      : 'Compare your move with other plans. Which piece could have done more?'
  return (
    <div className="stack">
      <Verdict klass={r.klass} san={r.san} loss={r.loss} />
      <Reasons reasons={revealed ? r.reasons : open} evidence={revealed} />
      {!revealed && <p>{question}</p>}
      {revealed && <p>Angel would play <b>{r.bestSan}</b>: <span className="muted">{r.bestLine.join(' ')}</span></p>}
      <div className="row">
        <button className="btn primary" onClick={takeBack}>Try another move</button>
        {!revealed && <button className="btn" onClick={reveal}>Show the answer</button>}
        <button className="btn quiet" onClick={goOn}>Play on</button>
      </div>
    </div>
  )
}

const WORD: Record<V, [string, string]> = { right: ['Right.', 't-best'], partly: ['Partly.', 't-inaccuracy'], missed: ['Not seen.', 't-mistake'], skipped: ['', ''] }
function Think({ ready, busy, feedback, onAsk, onFocus, thinking }: { ready: boolean; busy: boolean; feedback: Feedback[] | null; onAsk: (a: Answers) => void; onFocus: (s: string[]) => void; thinking: boolean }) {
  const [a, setA] = useState<Answers>({})
  return (
    <details className="panel" open>
      <summary>Think it through before you move</summary>
      <form className="qa" onSubmit={(e) => { e.preventDefault(); onAsk(a) }}>
        {QUESTIONS.map((q) => {
          const f = feedback?.find((x) => x.id === q.id)
          return (
            <div className="field" key={q.id}>
              <label htmlFor={`q-${q.id}`}>{q.ask}</label>
              <input id={`q-${q.id}`} type="text" autoComplete="off" autoCapitalize="off" value={a[q.id] ?? ''} placeholder={q.placeholder} onChange={(e) => setA({ ...a, [q.id]: e.target.value })} />
              {f && (
                <p className="fb" onMouseEnter={() => onFocus(f.squares)} onMouseLeave={() => onFocus([])}>
                  {WORD[f.verdict][0] && <b className={WORD[f.verdict][1]}>{WORD[f.verdict][0]}</b>}{f.text}
                </p>
              )}
            </div>
          )
        })}
        <div className="row">
          <button className="btn" disabled={!ready || busy}>{busy ? 'Comparing…' : 'Check my thinking'}</button>
          {!ready && <span className="small faint">{thinking ? 'Available on your turn' : 'Angel is studying the position…'}</span>}
        </div>
      </form>
    </details>
  )
}
