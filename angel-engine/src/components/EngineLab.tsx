/** Engine learning in the browser: self-play, tuning and a match against the current weights. */
import { useEffect, useRef, useState } from 'react'
import { engine } from '../app/resources'
import { uid, useApp } from '../app/store'
import type { MatchResult, TuneResult } from '../engine/types'
import { Figure, LineChart } from './charts'
import { download, when } from './ui'

type Stage = 'idle' | 'playing' | 'tuning' | 'testing' | 'done'
interface Run { stage: Stage; games: number; positions: number; results: [number, number, number]; epochs: { epoch: number; train: number; holdout: number }[]; tuned: TuneResult | null; match: MatchResult | null; error: string }
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(0)}`
const EMPTY: Run = { stage: 'idle', games: 0, positions: 0, results: [0, 0, 0], epochs: [], tuned: null, match: null, error: '' }

export function EngineLab() {
  const { weights, settings, set, saveWeights, deleteWeights } = useApp()
  const [games, setGames] = useState(200)
  const [pairs, setPairs] = useState(20)
  const [nodes, setNodes] = useState(800)
  const [run, setRun] = useState<Run>(EMPTY)
  const [saved, setSaved] = useState(false)
  const stop = useRef(false)
  useEffect(() => () => void (stop.current = true), [])
  const active = weights.find((w) => w.id === settings.weights)
  const busy = run.stage === 'playing' || run.stage === 'tuning' || run.stage === 'testing'

  const start = async () => {
    stop.current = false
    setSaved(false)
    const r: Run = { ...EMPTY, results: [0, 0, 0], epochs: [], stage: 'playing' }
    const put = () => setRun({ ...r, epochs: [...r.epochs], results: [...r.results] as Run['results'] })
    put()
    const e = engine('training')
    const seed = Math.floor(Math.random() * 1e9)
    try {
      await e.setWeights(active ? { text: active.text } : 'shipped')
      await e.trainReset()
      for (let i = 0; i < games && !stop.current; i++) {
        const g = await e.trainGame(nodes, seed + i)
        r.games = i + 1
        r.positions = g.positions
        r.results[g.result === 1 ? 0 : g.result === 0 ? 2 : 1]++
        put()
      }
      if (stop.current) return setRun({ ...r, stage: 'idle' })
      r.stage = 'tuning'
      put()
      r.tuned = await e.trainTune(25, (x) => { r.epochs.push(x); put() })
      if (r.tuned.holdoutAfter >= r.tuned.holdoutBefore) {
        r.stage = 'done'
        return put()
      }
      r.stage = 'testing'
      put()
      for (let i = 0; i < pairs && !stop.current; i++) {
        r.match = await e.trainMatch(nodes, seed + 5000 + i)
        put()
      }
      r.stage = 'done'
      put()
    } catch (x) {
      setRun({ ...r, stage: 'idle', error: x instanceof Error ? x.message : String(x) })
    }
  }
  const keep = async () => {
    const m = run.match
    await saveWeights({
      id: uid(), name: `Trained ${when(Date.now())}`, date: Date.now(), text: await engine('training').candidateWeights(),
      note: `${run.games} self-play games, ${run.positions} positions, starting from ${active?.name ?? 'the shipped weights'}`,
      elo: m?.elo ?? null, margin: m?.margin ?? null, games: m ? m.win + m.draw + m.loss : 0,
    })
    setSaved(true)
  }
  const m = run.match
  const verdict = !m ? 'The held-back games were not predicted any better, so the weights were left unchanged. More self-play games give the training more to learn from.' : (m.elo - m.margin > 0 ? 'The trained weights are measurably stronger in this match.' : m.elo + m.margin < 0 ? 'The trained weights are weaker. Discard them.' : 'The difference is within the margin of error, so this match does not show an improvement. More games would narrow it.')
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="wide">
        <div className="panel stack">
          <h2>Training run</h2>
          <p className="muted">Angel plays itself, fits its {'~600'} evaluation weights to the results by gradient descent, then plays the new weights against the old. The evaluation is a tuned linear model, not a neural network.</p>
          <div className="cols" style={{ gap: 14 }}>
            <Num id="lg" label="Self-play games" value={games} min={10} max={3000} set={setGames} disabled={busy} />
            <Num id="ln" label="Positions searched per move" value={nodes} min={300} max={20000} set={setNodes} disabled={busy} />
            <Num id="lp" label="Test game pairs" value={pairs} min={5} max={250} set={setPairs} disabled={busy} />
          </div>
          <div className="row">
            {busy ? <button className="btn" onClick={() => (stop.current = true)}>Stop</button> : <button className="btn primary" onClick={() => void start()}>Start training</button>}
            {busy && <span className="muted"><span className="pulse" />{run.stage === 'playing' ? `Self-play game ${run.games + 1} of ${games}` : run.stage === 'tuning' ? `Tuning, pass ${run.epochs.length} of 25` : `Test pair ${m ? (m.win + m.draw + m.loss) / 2 + 1 : 1} of ${pairs}`}</span>}
          </div>
          {run.error && <div className="note error">{run.error}</div>}
          {run.games > 0 && (
            <dl className="kv">
              <dt>Self-play results</dt><dd>White {run.results[0]}, draws {run.results[1]}, Black {run.results[2]}</dd>
              <dt>Training positions</dt><dd>{run.positions.toLocaleString()}</dd>
              {run.tuned && <><dt>Error on games held back</dt><dd>{run.tuned.holdoutBefore.toFixed(5)} to {run.tuned.holdoutAfter.toFixed(5)}</dd></>}
              {m && <><dt>New weights against old</dt><dd>+{m.win} ={m.draw} −{m.loss}</dd><dt>Elo difference, 95% range</dt><dd>{signed(m.elo)} ± {m.margin.toFixed(0)}</dd></>}
            </dl>
          )}
          {run.stage === 'done' && (
            <div className="stack">
              <p>{verdict}</p>
              {m && <div className="row"><button className="btn" onClick={() => void keep()} disabled={saved}>{saved ? 'Saved below' : 'Save these weights'}</button></div>}
            </div>
          )}
        </div>
        <div className="panel">
          {run.epochs.length > 1 ? (
            <Figure title="Prediction error" sub="Lower is better. Held-back games are never trained on, so that curve is the honest one" table={{ head: ['Pass', 'Training', 'Held back'], rows: run.epochs.map((x) => [x.epoch, x.train.toFixed(5), x.holdout.toFixed(5)]) }}>
              <LineChart label="Prediction error by training pass" format={(v) => v.toFixed(4)} series={[
                { name: 'Training games', tone: 1, points: run.epochs.map((x) => ({ x: String(x.epoch), y: x.train })) },
                { name: 'Held-back games', tone: 2, points: run.epochs.map((x) => ({ x: String(x.epoch), y: x.holdout })) },
              ]} />
            </Figure>
          ) : (
            <>
              <h3>What to expect</h3>
              <p className="muted" style={{ marginTop: 6 }}>The shipped weights already come from a long run of this same process on a faster machine. A short run in the browser shows how it works and usually ends with no clear gain; that is reported as such.</p>
            </>
          )}
        </div>
      </div>
      <div className="panel">
        <h2 style={{ marginBottom: 12 }}>Evaluation weights</h2>
        <ul className="list">
          <li className="item">
            <div><b>Shipped weights</b><p className="small muted">Tuned on Angel's own self-play games before release</p></div>
            <button className="btn" disabled={!settings.weights} onClick={() => set({ weights: null })}>{settings.weights ? 'Use' : 'In use'}</button>
          </li>
          {weights.map((w) => (
            <li className="item" key={w.id}>
              <div>
                <b>{w.name}</b>
                <p className="small muted">{w.note}. {w.elo !== null && `Tested at ${signed(w.elo)} ± ${w.margin?.toFixed(0)} Elo over ${w.games} games.`}</p>
              </div>
              <div className="row">
                <button className="btn" disabled={settings.weights === w.id} onClick={() => set({ weights: w.id })}>{settings.weights === w.id ? 'In use' : 'Use'}</button>
                <button className="btn quiet" onClick={() => download(`${w.name}.weights`, w.text.replace(/;/g, '\n'))}>Download</button>
                <button className="btn quiet" onClick={() => void deleteWeights(w.id)}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
        <LoadWeights />
      </div>
    </div>
  )
}

function LoadWeights() {
  const { saveWeights } = useApp()
  const [error, setError] = useState('')
  return (
    <div className="field" style={{ marginTop: 16 }}>
      <label htmlFor="wfile">Load a weights file</label>
      <input id="wfile" type="file" accept=".weights,.txt" onChange={async (e) => {
        const f = e.target.files?.[0]
        if (!f) return
        try {
          const text = (await f.text()).trim().replace(/\r?\n/g, ';')
          // The engine validates the file before it is stored.
          await engine('training').setWeights({ text })
          await saveWeights({ id: uid(), name: f.name.replace(/\.\w+$/, ''), date: Date.now(), text, note: 'Loaded from a file', elo: null, margin: null, games: 0 })
          setError('')
        } catch (x) {
          setError(x instanceof Error ? x.message : String(x))
        }
      }} />
      {error && <span className="small t-blunder">{error}</span>}
    </div>
  )
}
function Num({ id, label, value, min, max, set, disabled }: { id: string; label: string; value: number; min: number; max: number; set: (v: number) => void; disabled: boolean }) {
  return <div className="field"><label htmlFor={id}>{label}</label><input id={id} type="number" min={min} max={max} value={value} disabled={disabled} onChange={(e) => set(Number(e.target.value))} onBlur={() => set(Math.max(min, Math.min(max, Math.round(value) || min)))} /></div>
}
