import { useMemo } from 'react'
import { go, href } from '../app/router'
import { useApp } from '../app/store'
import { Bars, Figure, LineChart, type BarRow } from '../components/charts'
import { EngineLab } from '../components/EngineLab'
import { Head, pct, Seg, show, Stat, when } from '../components/ui'
import { CLASS_LABEL, CLASSES } from '../analysis/judge'
import { TERRAIN_LABEL, type Terrain } from '../coach/terrain'
import { adaptiveStyle, TRAIT_LABEL, TRAITS } from '../engine/adaptive/style'
import { MIN, MOTIF_NOUN, RECENT, resolved, priorities } from '../player/profile'

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

export function Development({ arg }: { arg: string }) {
  const tab = arg === 'angel' ? 'angel' : 'you'
  return (
    <>
      <Head title="Development" actions={<Seg label="Whose development" value={tab} onChange={(t) => go('development', t === 'angel' ? t : '')} options={[['you', 'You'], ['angel', 'Angel']]} />}>
        {tab === 'you' ? 'Measured from your reviewed games. Anything inferred is marked as an estimate, and small samples are left blank.' : "Train Angel's evaluation on games it plays against itself, then test whether the result is really stronger."}
      </Head>
      {tab === 'you' ? <You /> : <EngineLab />}
    </>
  )
}

function You() {
  const { profile: p, games, exercises, attempts, snapshots } = useApp()
  const weak = useMemo(() => priorities(p, games), [p, games])
  const gone = useMemo(() => resolved(games), [games])
  const plan = useMemo(() => adaptiveStyle(p), [p])
  if (!p.reviewed) {
    return (
      <div className="empty">
        <p>{p.games ? 'Your games have not been reviewed yet. Angel does this in the background after each game.' : 'There is nothing to show yet. Play or import a game and Angel will start measuring.'}</p>
        <a className="btn" href={href('challenge')}>Play a game</a>
      </div>
    )
  }
  const label = (d: number) => when(d)
  const last = p.series.slice(-40)
  const est = last.filter((s) => s.estimate !== null)
  const motifs = p.motifs.filter((m) => m.chances > 0)
  const terrain = (Object.entries(p.terrain) as [Terrain, (typeof p.terrain)[Terrain]][]).filter(([, t]) => t.n > 0).sort((a, b) => b[1].value - a[1].value)
  const solved = exercises.filter((e) => e.solved > 0).length
  const recurring = exercises.filter((e) => e.attempts - e.solved >= 2)
  const phase = (k: 'opening' | 'middlegame' | 'endgame'): BarRow => ({ label: cap(k), value: p.phases[k].reliable ? p.phases[k].value : 0, text: show(p.phases[k], (v) => pct(v)), detail: p.phases[k].reliable ? `${p.phases[k].n} moves` : `${p.phases[k].n} of ${MIN.terrain} moves needed` })
  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="stats" style={{ marginBottom: 0 }}>
        <Stat label="Playing strength" estimate value={p.strength?.value ?? '–'} detail={p.strength ? `${p.strength.low} to ${p.strength.high}, ${p.strength.games} games` : `needs ${MIN.rating} unassisted games`} />
        <Stat label="Accuracy" value={show(p.accuracy, (v) => pct(v))} detail={`${p.accuracy.n} moves in ${p.reviewed} games`} />
        <Stat label="Blunders per 100 moves" value={show(p.blunderRate, (v) => v.toFixed(1))} detail={`${p.classes.blunder} in total`} />
        <Stat label="Won, drawn, lost" value={`${p.record.win}–${p.record.draw}–${p.record.loss}`} detail={`White ${p.recordBySide.w.win}–${p.recordBySide.w.draw}–${p.recordBySide.w.loss}, Black ${p.recordBySide.b.win}–${p.recordBySide.b.draw}–${p.recordBySide.b.loss}`} />
        <Stat label="Tactical chances taken" value={show(p.tactics, (v) => pct(100 * v))} detail={`${p.tactics.n} chances`} />
      </div>

      <div className="cols">
        <div className="panel">
          <Figure title="Accuracy by game" sub="Measured; 100% means no win chance was given away" table={{ head: ['Date', 'Accuracy', 'Blunders', 'Moves'], rows: last.map((s) => [label(s.date), pct(s.accuracy, 1), s.blunders, s.moves]) }}>
            <LineChart label="Accuracy by game" min={0} max={100} format={(v) => `${v.toFixed(0)}%`} series={[{ name: 'Accuracy', tone: 1, points: last.map((s) => ({ x: label(s.date), y: s.accuracy, note: `${s.blunders} blunders in ${s.moves} moves` })) }]} />
          </Figure>
        </div>
        <div className="panel">
          <Figure title="Estimated strength by game" sub="Estimate on Angel's internal scale, from move quality and results" table={{ head: ['Date', 'Estimate'], rows: est.map((s) => [label(s.date), Math.round(s.estimate!)]) }}>
            {est.length >= MIN.rating ? <LineChart label="Estimated strength by game" format={(v) => v.toFixed(0)} series={[{ name: 'Estimate', tone: 1, points: est.map((s) => ({ x: label(s.date), y: s.estimate })) }]} />
              : <p className="muted">Shown after {MIN.rating} unassisted games of at least 12 moves. You have {est.length}.</p>}
          </Figure>
        </div>
      </div>

      <h2>Tactics</h2>
      <div className="cols">
        <div className="panel">
          <Figure title="Chances taken by pattern" sub="How often you played the winning idea when it was there" table={{ head: ['Pattern', 'Chances', 'Found', 'Allowed'], rows: p.motifs.map((m) => [cap(MOTIF_NOUN[m.kind]), m.chances, m.found, m.allowed]) }}>
            {motifs.length ? <Bars max={100} rows={motifs.slice(0, 8).map((m) => ({ label: cap(MOTIF_NOUN[m.kind]), value: (100 * m.found) / m.chances, text: `${m.found}/${m.chances}`, muted: m.chances < MIN.motif, detail: m.chances < MIN.motif ? 'too few to judge' : undefined }))} /> : <p className="muted">No winning tactics came up in your games yet.</p>}
          </Figure>
        </div>
        <div className="panel">
          <Figure title="Move quality" sub={`${p.reviewed} reviewed games`} table={{ head: ['Class', 'Moves'], rows: CLASSES.map((c) => [CLASS_LABEL[c], p.classes[c]]) }}>
            <Bars rows={CLASSES.map((c) => ({ label: CLASS_LABEL[c], value: p.classes[c], text: String(p.classes[c]) }))} />
          </Figure>
        </div>
      </div>

      <h2>Strategy</h2>
      <div className="cols">
        <div className="panel">
          <Figure title="Where you lose the most" sub={`Win chance lost per move${p.reviewed > RECENT ? ` in your last ${RECENT} games` : ''} by type of position; your average is ${p.avgLoss.value.toFixed(1)}%`} table={{ head: ['Position', 'Lost per move', 'Moves', 'Blunders'], rows: terrain.map(([k, t]) => [TERRAIN_LABEL[k], pct(t.value, 1), t.n, t.blunders]) }}>
            <Bars rows={terrain.map(([k, t]) => ({ label: TERRAIN_LABEL[k], value: t.value, text: pct(t.value, 1), muted: !t.reliable, detail: t.reliable ? `${t.n} moves` : `only ${t.n} moves, too few to judge` }))} />
          </Figure>
        </div>
        <div className="panel">
          <Figure title="Accuracy by phase" sub="Measured" table={{ head: ['Phase', 'Accuracy', 'Moves'], rows: (['opening', 'middlegame', 'endgame'] as const).map((k) => [cap(k), show(p.phases[k], (v) => pct(v, 1)), p.phases[k].n]) }}>
            <Bars max={100} rows={[phase('opening'), phase('middlegame'), phase('endgame')]} />
          </Figure>
        </div>
        <div className="panel">
          <h3>Style <span className="tag">estimate</span></h3>
          <dl className="kv" style={{ marginTop: 12 }}>
            <dt>Attacking tendency</dt><dd>{show(p.style.aggression, (v) => `${v.toFixed(0)} of 100, ${v > 58 ? 'attacking' : v < 42 ? 'defensive' : 'even'}`)}</dd>
            <dt>Even exchanges per 40 moves</dt><dd>{show(p.style.trades, (v) => v.toFixed(1))}</dd>
            <dt>Sound sacrifices per 100 moves</dt><dd>{show(p.style.sacrifices, (v) => v.toFixed(1))}</dd>
            <dt>Castling, on average</dt><dd>{show(p.style.castling, (v) => `move ${Math.floor(v / 2) + 1}`)}</dd>
            {p.firstMoves.filter((f) => f.moves.length).map((f) => <div key={f.as} style={{ display: 'contents' }}><dt>First move {f.as === 'White' ? 'as White' : f.as}</dt><dd>{f.moves.slice(0, 2).map((m) => `${m.san} (${m.n})`).join(', ')}</dd></div>)}
            {p.openings[0] && <><dt>Most played opening</dt><dd>{p.openings[0].name} ({p.openings[0].games})</dd></>}
          </dl>
          {p.reviewed < MIN.style && <p className="small faint" style={{ marginTop: 10 }}>Style values appear after {MIN.style} reviewed games.</p>}
        </div>
      </div>

      <h2>Training and priorities</h2>
      <div className="cols">
        <div className="panel">
          <h3 style={{ marginBottom: 12 }}>Current priorities</h3>
          {weak.length ? <ul className="list">{weak.slice(0, 5).map((w) => <li key={w.id} className="item"><div><b>{w.label}</b><p className="small muted">{w.detail}</p></div><a className="btn" href={href('training', w.theme)}>Train</a></li>)}</ul> : <p className="muted">Nothing stands out from the samples so far.</p>}
          {gone.length > 0 && <><h3 style={{ margin: '18px 0 8px' }}>Resolved</h3><ul className="small muted">{gone.map((w) => <li key={w.id}>{w.label}: seen in your earlier games, no longer in the recent half</li>)}</ul></>}
        </div>
        <div className="panel">
          <h3 style={{ marginBottom: 12 }}>Exercises</h3>
          <dl className="kv">
            <dt>Attempts</dt><dd>{attempts.length}</dd>
            <dt>Success rate</dt><dd>{attempts.length ? pct((100 * p.training.correct) / attempts.length) : '–'}</dd>
            <dt>Different exercises solved</dt><dd>{solved}</dd>
            <dt>Missed twice or more</dt><dd>{recurring.length}</dd>
          </dl>
        </div>
        <div className="panel">
          <h3 style={{ marginBottom: 12 }}>How the adaptive opponent sees you</h3>
          {plan.reasons.length ? (
            <div className="stack">
              <ul className="stack tight">{plan.reasons.map((r) => <li key={r.text} className="small">{r.text}</li>)}</ul>
              <Bars max={1.2} rows={TRAITS.filter((k) => Math.abs(plan.style[k]) > 0.05).map((k) => ({ label: `${plan.style[k] > 0 ? 'More' : 'Less'} ${TRAIT_LABEL[k].replace(/^a /, '')}`, value: Math.abs(plan.style[k]), text: plan.style[k].toFixed(1).replace('-', '−') }))} />
            </div>
          ) : <p className="muted">No type of position costs you clearly more than the others yet, so it plays balanced.</p>}
          {snapshots.length > 1 && <p className="small faint" style={{ marginTop: 10 }}>These parameters have been updated {snapshots.length} times since {when(snapshots[0].date)}.</p>}
        </div>
      </div>
    </div>
  )
}
