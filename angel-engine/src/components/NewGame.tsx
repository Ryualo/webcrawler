/** Opponent setup. Strength, search limits, personality and adaptation are separate controls. */
import { validateFen } from 'chess.js'
import { useMemo, useState } from 'react'
import { useApp } from '../app/store'
import type { SessionStore } from '../app/session'
import { LEVELS } from '../engine/adaptive/levels'
import { adaptiveStyle, PERSONALITIES, type PersonalityId } from '../engine/adaptive/style'
import type { Side } from '../engine/types'
import { Check, Seg } from './ui'

export function NewGame({ begin, verb }: { begin: SessionStore['begin']; verb: string }) {
  const { settings, set, profile } = useApp()
  const o = settings.opponent
  const patch = (p: Partial<typeof o>) => set({ opponent: { ...o, ...p } })
  const [side, setSide] = useState<Side | 'random'>('w')
  const [fen, setFen] = useState('')
  const lvl = LEVELS[o.level - 1]
  const plan = useMemo(() => adaptiveStyle(profile), [profile])
  const bad = fen.trim() !== '' && !validateFen(fen.trim()).ok
  return (
    <form className="panel" onSubmit={(e) => { e.preventDefault(); if (!bad) begin(side, o, fen.trim() || undefined) }}>
      <section className="stack">
        <div className="field">
          <span className="label">You play</span>
          <Seg label="Your colour" value={side} onChange={setSide} options={[['w', 'White'], ['b', 'Black'], ['random', 'Random']]} />
        </div>
        <div className="field">
          <label htmlFor="level">Strength <output>Level {lvl.level}: {lvl.name}</output></label>
          <input id="level" type="range" min={1} max={LEVELS.length} value={o.level} onChange={(e) => patch({ level: Number(e.target.value) })} />
          <span className="small faint">About {lvl.rating} on Angel's own scale, which is not a FIDE or online rating.</span>
        </div>
      </section>
      <section className="stack">
        <div className="field">
          <span className="label">Personality</span>
          <div className="pick" role="group" aria-label="Personality">
            {(Object.keys(PERSONALITIES) as PersonalityId[]).map((k) => (
              <button type="button" key={k} aria-pressed={o.personality === k} onClick={() => patch({ personality: k })}>
                {PERSONALITIES[k].name}
              </button>
            ))}
          </div>
          <span className="small muted">{PERSONALITIES[o.personality].blurb}</span>
        </div>
        <Check checked={o.adapt} onChange={(adapt) => patch({ adapt })}>
          Adapt to my games{!o.adapt && <><br /><span className="small muted">Your history is ignored; the adaptive personality plays as balanced.</span></>}
        </Check>
        {o.personality === 'adaptive' && o.adapt && (
          <div className="note small">
            {plan.reasons.length ? <ul className="stack tight">{plan.reasons.slice(0, 3).map((r) => <li key={r.text}>{r.text}</li>)}</ul>
              : 'No clear pattern in your reviewed games yet, so it plays balanced for now.'}
          </div>
        )}
      </section>
      <section>
        <details>
          <summary>Search limits and start position</summary>
          <div className="stack">
            <div className="field">
              <label htmlFor="time">Thinking time per move <output>up to {(o.moveTimeMs / 1000).toFixed(1)} s</output></label>
              <input id="time" type="range" min={500} max={15000} step={500} value={o.moveTimeMs} onChange={(e) => patch({ moveTimeMs: Number(e.target.value) })} />
            </div>
            <div className="field">
              <label htmlFor="depth">Maximum search depth <output>{o.maxDepth ?? 'automatic'}</output></label>
              <input id="depth" type="range" min={0} max={24} value={o.maxDepth ?? 0} onChange={(e) => patch({ maxDepth: Number(e.target.value) || null })} />
            </div>
            <Check checked={o.useBook} onChange={(useBook) => patch({ useBook })}>Vary the opening with named reference lines</Check>
            <div className="field">
              <label htmlFor="fen">Start from a position (FEN)</label>
              <input id="fen" type="text" value={fen} placeholder="Leave empty for the normal start" onChange={(e) => setFen(e.target.value)} aria-invalid={bad} />
              {bad && <span className="small t-blunder">{validateFen(fen.trim()).error}</span>}
            </div>
          </div>
        </details>
      </section>
      <section><button className="btn primary" disabled={bad}>{verb}</button></section>
    </form>
  )
}
