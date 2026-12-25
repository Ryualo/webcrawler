import { useState } from 'react'
import { go } from '../app/router'
import { useChallenge } from '../app/session'
import { useApp } from '../app/store'
import { GameBoard, useGameView } from '../components/GameBoard'
import { NewGame } from '../components/NewGame'
import { Head, MoveList, scoreWord } from '../components/ui'
import { Board } from '../components/Board'
import { START_FEN } from '../engine/opening/book'
import { formatScore } from '../engine/protocol'
import { PERSONALITIES, TRAIT_LABEL, TRAITS } from '../engine/adaptive/style'
import type { Decision } from '../engine/adaptive/choose'

export function Challenge() {
  const s = useChallenge()
  if (!s.active) {
    return (
      <>
        <Head title="Challenge">Play Angel. It moves with its own engine and, if you allow it, steers toward the positions your games show you find hardest.</Head>
        <div className="play">
          <div className="boardbox"><Board fen={START_FEN} /></div>
          <div className="side"><NewGame begin={s.begin} verb="Start game" /></div>
        </div>
      </>
    )
  }
  return <Game />
}

function Game() {
  const s = useChallenge()
  const view = useGameView(s)
  const [note, setNote] = useState('')
  const [ask, setAsk] = useState(false)
  const reviewed = useApp((a) => a.games.find((g) => g.id === s.id)?.reviews)
  const review = useApp((a) => a.review)
  const p = PERSONALITIES[s.settings!.personality]
  const last = [...(s.decisions ?? [])].reverse().find((d) => d.ply < view.at)
  return (
    <>
      <Head title={s.over ? `You ${scoreWord(s.over.score).toLowerCase()}` : 'Challenge'} actions={s.over ? (
        <>
          <button className="btn" onClick={() => go('analysis', s.id!)}>Analyse game</button>
          <button className="btn primary" onClick={s.abandon}>New game</button>
        </>
      ) : undefined}>
        {s.over ? `By ${s.over.reason}. ${reviewed ? 'The review is ready.' : review?.gameId === s.id ? 'Angel is reviewing your moves now; you can keep using the app.' : ''}`
          : `${p.name}, level ${s.settings!.level}${s.settings!.personality === 'adaptive' ? (s.settings!.adapt ? ', adapting to you' : ', adaptation off') : ''}`}
      </Head>
      <div className="play">
        <GameBoard s={s} view={view} evalScore={s.over ? (view.at ? s.evals![view.at - 1] ?? null : 20) : undefined} />
        <div className="side">
          {s.error && <div className="note error row between"><span>{s.error}</span><button className="btn" onClick={s.retryThinking}>Try again</button></div>}
          <div className="panel">
            <section>
              <MoveList sans={view.sans} start={s.start!.split(' ')[1] === 'b' ? 1 : 0} current={view.at} onPick={view.setAt} />
            </section>
            {!s.over && (
              <section className="stack tight">
                <div className="row">
                  <button className="btn" onClick={s.takeBack} disabled={(s.moves?.length ?? 0) < (s.userSide === 'w' ? 1 : 2)}>Take back</button>
                  <button className="btn" onClick={() => setNote(s.offerDraw())} disabled={s.thinking}>Offer draw</button>
                  {ask ? (
                    <>
                      <button className="btn danger" onClick={() => { setAsk(false); s.resign() }}>Resign this game</button>
                      <button className="btn quiet" onClick={() => setAsk(false)}>Keep playing</button>
                    </>
                  ) : <button className="btn quiet" onClick={() => setAsk(true)}>Resign</button>}
                </div>
                {note && <p className="small muted" role="status">{note}</p>}
                {s.assisted && <p className="small faint">You took back a move, so this game will not count toward your strength estimate.</p>}
              </section>
            )}
          </div>
          {last && <Reasoning d={last} over={!!s.over} />}
        </div>
      </div>
    </>
  )
}

/** Shows how Angel picked its move: its own candidates, and what the personality added. */
function Reasoning({ d, over }: { d: Decision; over: boolean }) {
  return (
    <details className="panel" open={over}>
      <summary>Why Angel played {d.san}</summary>
      <p>{d.why}</p>
      <div className="table-wrap" style={{ marginTop: 12 }}>
        <table>
          <thead><tr><th>Candidate</th><th className="r">Engine score</th><th className="r">Style</th><th>Leads toward</th></tr></thead>
          <tbody>
            {d.candidates.map((c) => {
              const t = c.traits
              const lead = t && TRAITS.filter((k) => Math.abs(t[k]) >= 0.25).sort((a, b) => Math.abs(t[b]) - Math.abs(t[a])).slice(0, 2)
              return (
                <tr key={c.uci}>
                  <td>{c.uci === d.uci ? <b>{c.san}</b> : c.san}</td>
                  <td className="r">{formatScore(c.score)}</td>
                  <td className="r">{c.bonus ? `${c.bonus > 0 ? '+' : '−'}${(Math.abs(c.bonus) / 100).toFixed(2)}` : '0'}</td>
                  <td className="muted">{lead?.length ? lead.map((k) => `${t![k] > 0 ? 'more' : 'less'} ${TRAIT_LABEL[k].replace(/^a /, '')}`).join(', ') : ''}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="small faint" style={{ marginTop: 10 }}>
        {d.source === 'book' ? 'Opening move' : `Depth ${d.depth}, ${d.nodes.toLocaleString()} positions`}. Style can shift a choice by at most 0.30 pawns.
      </p>
    </details>
  )
}
