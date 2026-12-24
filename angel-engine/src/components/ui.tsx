/** Shared interface pieces. */
import type { ReactNode } from 'react'
import { CLASS_GLYPH, CLASS_LABEL, winPct, type MoveClass } from '../analysis/judge'
import { PIECE_VALUE } from '../analysis/chess'
import type { Reason } from '../coach/explain'
import type { MoveReview } from '../coach/review'
import { formatScore } from '../engine/protocol'
import type { Side } from '../engine/types'
import type { Stat as StatValue } from '../player/profile'
import { Piece } from './pieces'

export function Head({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="head">
      <div>
        <h1>{title}</h1>
        {children && <p>{children}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </header>
  )
}
export function Stat({ label, value, detail, estimate }: { label: string; value: ReactNode; detail?: ReactNode; estimate?: boolean }) {
  return (
    <div className="stat">
      <div className="k">{label}{estimate && <span className="tag">estimate</span>}</div>
      <div className="v">{value}</div>
      {detail && <div className="d">{detail}</div>}
    </div>
  )
}
export const show = (s: StatValue, f: (v: number) => string) => (s.n && s.reliable ? f(s.value) : '–')
export const pct = (v: number, d = 0) => `${v.toFixed(d)}%`

export function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, l]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  )
}
export function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>
}

export function EvalBar({ score, side }: { score: number | null; side: Side }) {
  const p = score === null ? 50 : winPct(score)
  return (
    <div className={`evalbar${side === 'b' ? ' flip' : ''}`} role="img" aria-label={score === null ? 'No evaluation' : `Evaluation ${formatScore(score)} from White's view`} title={score === null ? '' : formatScore(score)}>
      <div style={{ transform: `scaleY(${p / 100})` }} />
    </div>
  )
}

const START: Record<string, number> = { q: 1, r: 2, b: 2, n: 2, p: 8 }
/** Pieces `side` has captured, and its material lead. */
export function Captured({ fen, side }: { fen: string; side: Side }) {
  const board = fen.split(' ')[0]
  const count = (c: string) => board.split(c).length - 1
  const theirs = (k: string) => (side === 'w' ? k : k.toUpperCase())
  const lead = Object.keys(START).reduce((a, k) => a + PIECE_VALUE[k] * (count(side === 'w' ? k.toUpperCase() : k) - count(theirs(k))), 0)
  return (
    <span className="caps">
      {Object.entries(START).flatMap(([k, n]) => Array.from({ length: Math.max(0, n - count(theirs(k))) }, (_, i) => <Piece key={k + i} code={theirs(k)} />))}
      {lead > 0 && <span>+{lead}</span>}
    </span>
  )
}

/** Two-column move list with annotation glyphs. */
export function MoveList({ sans, start = 0, current, onPick, reviews }: { sans: string[]; start?: 0 | 1; current: number; onPick: (n: number) => void; reviews?: Record<number, MoveReview> }) {
  if (!sans.length) return <p className="faint small">No moves yet.</p>
  const cells: ReactNode[] = []
  const all = [...Array(start).fill(null), ...sans]
  for (let i = 0; i < all.length; i += 2) {
    cells.push(<span className="no" key={`n${i}`}>{i / 2 + 1}.</span>)
    for (const j of [i, i + 1]) {
      if (all[j] == null) {
        cells.push(<span key={j} className="faint">{j < all.length ? '…' : ''}</span>)
        continue
      }
      const n = j - start
      const k = reviews?.[n]?.klass
      cells.push(
        <button key={j} className="mv" aria-current={current === n + 1 ? 'true' : undefined} ref={current === n + 1 ? scrollIn : undefined} onClick={() => onPick(n + 1)}>
          {all[j]}{k && CLASS_GLYPH[k] && <span className={`glyph ${k}`} title={CLASS_LABEL[k]}>{CLASS_GLYPH[k]}</span>}
        </button>,
      )
    }
  }
  return <div className="moves pairs">{cells}</div>
}
/** Scrolls inside the list only, never the page. */
function scrollIn(el: HTMLElement | null) {
  const box = el?.closest<HTMLElement>('.moves')
  if (!el || !box) return
  const top = el.offsetTop - box.offsetTop
  if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - 30) box.scrollTop = top - box.clientHeight / 2
}

export function Verdict({ klass, san, loss }: { klass: MoveClass; san: string; loss: number }) {
  return (
    <div className="verdict">
      <strong className={`t-${klass}`}>{CLASS_LABEL[klass]}{CLASS_GLYPH[klass] && ` ${CLASS_GLYPH[klass]}`}</strong>
      <span>{san}</span>
      {loss >= 0.5 && <span className="muted small">gives up {loss.toFixed(0) === '0' ? '<1' : loss.toFixed(0)}% win chance</span>}
    </div>
  )
}
export function Reasons({ reasons, evidence = true }: { reasons: Reason[]; evidence?: boolean }) {
  return (
    <ul className="stack">
      {reasons.map((r, i) => <li className="reason" key={i}>{r.text}{evidence && r.evidence && <small>{r.evidence}</small>}</li>)}
    </ul>
  )
}
export const when = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
export const scoreWord = (s: number | null) => (s === 1 ? 'Won' : s === 0 ? 'Lost' : s === 0.5 ? 'Drew' : 'Unfinished')
export function download(name: string, text: string, type = 'text/plain') {
  const u = URL.createObjectURL(new Blob([text], { type }))
  const a = Object.assign(document.createElement('a'), { href: u, download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(u), 1000)
}
