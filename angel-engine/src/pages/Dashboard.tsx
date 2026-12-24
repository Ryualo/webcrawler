import { useMemo } from 'react'
import { Chess } from 'chess.js'
import { fenAfter } from '../analysis/chess'
import { href } from '../app/router'
import { useChallenge, useCoach } from '../app/session'
import { useApp } from '../app/store'
import { Board } from '../components/Board'
import { Head, pct, scoreWord, show, Stat, when } from '../components/ui'
import { START_FEN } from '../engine/opening/book'
import { MIN, priorities } from '../player/profile'
import { queue, THEME_LABEL } from '../training/exercises'

export function Dashboard() {
  const { games, profile: p, exercises, attempts, review } = useApp()
  const ch = useChallenge()
  const co = useCoach()
  const weak = useMemo(() => priorities(p, games), [p, games])
  const due = queue(exercises, weak, Date.now(), null)
  const live = ch.active && !ch.over ? { s: ch, page: 'challenge' as const, name: 'challenge' } : co.active && !co.over ? { s: co, page: 'coach' as const, name: 'coached game' } : null
  const recent = [...games].reverse().slice(0, 6)
  const last = recent[0]
  const fen = live ? fenAfter(live.s.start!, live.s.moves!) : last?.finalFen ?? START_FEN
  const side = live ? live.s.userSide! : last?.userSide ?? 'w'
  const moves = live ? live.s.moves! : last?.moves ?? []
  const tried = attempts.filter((a) => Date.now() - a.date < 7 * 86_400_000).length

  return (
    <>
      <Head title={games.length ? 'Welcome back' : 'Welcome to Angel'}>
        {games.length ? 'Where your chess stands and what is worth doing next.' : 'Angel is a chess engine built from scratch. It learns how you play, adjusts its play to you, and helps you improve.'}
      </Head>
      {games.length > 0 && (
        <div className="stats">
          <Stat label="Playing strength" estimate value={p.strength ? p.strength.value : '–'} detail={p.strength ? `between ${p.strength.low} and ${p.strength.high}` : `needs ${MIN.rating} reviewed games`} />
          <Stat label="Accuracy" value={show(p.accuracy, (v) => pct(v))} detail={p.accuracy.n ? `${p.accuracy.n} moves measured` : 'no reviewed moves yet'} />
          <Stat label="Results" value={`${p.record.win}–${p.record.draw}–${p.record.loss}`} detail="won, drawn, lost" />
          <Stat label="Blunders" value={show(p.blunderRate, (v) => v.toFixed(1))} detail="per 100 moves" />
        </div>
      )}
      <div className="play">
        <div className="boardbox">
          <Board fen={fen} side={side} lastMove={moves.at(-1) ?? null} label={live ? 'Game in progress' : 'Last game'} />
          <div className="row between">
            <p className="muted">
              {live ? `Your ${live.name} is waiting, ${new Chess(fen).turn() === side ? 'your move' : 'Angel is to move'}.` : last ? `Your last game: ${scoreWord(last.score).toLowerCase()} by ${last.reason}.` : 'Your first game starts here.'}
            </p>
            {live ? <a className="btn primary" href={href(live.page)}>Continue game</a>
              : last ? <a className="btn" href={href('analysis', last.id)}>Analyse it</a> : <a className="btn primary" href={href('challenge')}>Play Angel</a>}
          </div>
        </div>
        <div className="side">
          <div className="panel">
            <section>
              <h2>What to work on</h2>
              {weak.length ? (
                <ul className="list" style={{ marginTop: 12 }}>
                  {weak.slice(0, 3).map((w) => (
                    <li className="item" key={w.id}>
                      <div><b>{w.label}</b><p className="small muted">{w.detail}</p></div>
                      <a className="btn" href={href('training', w.theme)}>Train</a>
                    </li>
                  ))}
                </ul>
              ) : <p className="muted" style={{ marginTop: 6 }}>{p.reviewed ? 'No clear weakness stands out yet. A few more games will sharpen the picture.' : 'Angel names priorities once it has reviewed some of your games.'}</p>}
            </section>
            <section className="item">
              <div>
                <h2>{due.length} {due.length === 1 ? 'exercise' : 'exercises'} due</h2>
                <p className="small muted">{due[0] ? `Next: ${THEME_LABEL[due[0].theme].toLowerCase()}. ` : ''}{tried ? `${tried} solved or tried this week.` : 'None tried this week.'}</p>
              </div>
              <a className="btn" href={href('training')}>Practise</a>
            </section>
            <section className="row">
              {!live && last && <a className="btn primary" href={href('challenge')}>New challenge</a>}
              <a className="btn" href={href('coach')}>{co.active && !co.over ? 'Back to the coach' : 'Play with the coach'}</a>
            </section>
          </div>
          <div className="panel">
            <h2 style={{ marginBottom: 12 }}>Recent games</h2>
            {recent.length ? (
              <ul className="list">
                {recent.map((g) => {
                  const s = p.series.find((x) => x.id === g.id)
                  return (
                    <li key={g.id} className="item">
                      <div>
                        <a className="link" href={href('analysis', g.id)}>{scoreWord(g.score)} against {g.opponent.name}</a>
                        <p className="small muted">{when(g.date)}, {g.opening?.name ?? 'unnamed opening'}</p>
                      </div>
                      <span className="num muted">{s ? pct(s.accuracy) : review?.gameId === g.id ? 'reviewing' : 'not reviewed'}</span>
                    </li>
                  )
                })}
              </ul>
            ) : <p className="muted">Finished games are saved here automatically, with a review of every move. You can also import a PGN on the Analysis page.</p>}
          </div>
        </div>
      </div>
    </>
  )
}
