/** Small SVG charts with hover values and a table twin for every chart. */
import { useId, useRef, useState, type ReactNode } from 'react'

export interface Point { x: string; y: number | null; note?: string }
export interface Series { name: string; tone: 1 | 2; points: Point[] }

function useWidth() {
  const [w, setW] = useState(560)
  const ob = useRef<ResizeObserver | null>(null)
  const ref = (el: HTMLElement | null) => {
    ob.current?.disconnect()
    if (!el) return
    ob.current = new ResizeObserver(([e]) => setW(Math.max(220, e.contentRect.width)))
    ob.current.observe(el)
  }
  return [w, ref] as const
}

export function Figure({ title, sub, table, children }: { title: string; sub?: ReactNode; table?: { head: string[]; rows: (string | number)[][] }; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <figure className="figure">
      <figcaption>
        <div>
          <h3>{title}</h3>
          {sub && <p>{sub}</p>}
        </div>
        {table && table.rows.length > 0 && (
          <button className="link" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
            {open ? 'Show chart' : 'Show table'}
          </button>
        )}
      </figcaption>
      {open && table ? (
        <div className="table-wrap" id={id}>
          <table>
            <thead><tr>{table.head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : children}
    </figure>
  )
}

/** Round axis values: the widest step that still gives at least three lines. */
function ticks(lo: number, hi: number) {
  const mag = 10 ** Math.floor(Math.log10((hi - lo || 1) / 3))
  let out: number[] = []
  for (const k of [10, 5, 2.5, 2, 1]) {
    out = []
    for (let i = Math.ceil(lo / (k * mag)); i * k * mag <= hi + mag * 1e-6; i++) out.push(Number((i * k * mag).toPrecision(10)))
    if (out.length >= 3) break
  }
  return out
}

export function LineChart({ series, min, max, format = String, height = 190, label }: { series: Series[]; min?: number; max?: number; format?: (v: number) => string; height?: number; label: string }) {
  const [w, ref] = useWidth()
  const [hot, setHot] = useState<number | null>(null)
  const ys = series.flatMap((s) => s.points.map((p) => p.y)).filter((v): v is number => v !== null)
  if (!ys.length) return null
  let lo = min ?? Math.min(...ys)
  let hi = max ?? Math.max(...ys)
  if (min === undefined || max === undefined) {
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.12
    if (min === undefined) lo -= pad
    if (max === undefined) hi += pad
  }
  const n = Math.max(...series.map((s) => s.points.length))
  const L = 44
  const R = 14
  const T = 10
  const B = 26
  const X = (i: number) => L + (n === 1 ? (w - L - R) / 2 : (i / (n - 1)) * (w - L - R))
  const Y = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (height - T - B)
  const labels = series[0].points
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((w - L - R) / 90))))
  const pick = (cx: number, el: Element) => {
    const b = el.getBoundingClientRect()
    setHot(Math.max(0, Math.min(n - 1, Math.round((((cx - b.left) / b.width) * w - L) / (w - L - R) * (n - 1)) || 0)))
  }
  return (
    <div className="chart" ref={ref}>
      <svg
        width={w} height={height} role="img" aria-label={label} tabIndex={0}
        onPointerMove={(e) => pick(e.clientX, e.currentTarget)} onPointerLeave={() => setHot(null)} onBlur={() => setHot(null)} onFocus={() => setHot(n - 1)}
        onKeyDown={(e) => { if (e.key === 'ArrowLeft') setHot(Math.max(0, (hot ?? n) - 1)); if (e.key === 'ArrowRight') setHot(Math.min(n - 1, (hot ?? -1) + 1)) }}
      >
        {ticks(lo, hi).map((t) => (
          <g key={t}>
            <line x1={L} x2={w - R} y1={Y(t)} y2={Y(t)} className="grid" />
            <text x={L - 8} y={Y(t) + 4} textAnchor="end">{format(t)}</text>
          </g>
        ))}
        {labels.map((p, i) => i % every === 0 && (
          <text key={i} x={X(i)} y={height - 8} textAnchor={n > 1 && i === 0 ? 'start' : 'middle'}>{p.x}</text>
        ))}
        {hot !== null && <line x1={X(hot)} x2={X(hot)} y1={T} y2={height - B} className="cross" />}
        {series.map((s) => {
          let d = ''
          let pen = false
          s.points.forEach((p, i) => {
            if (p.y === null) return void (pen = false)
            d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p.y).toFixed(1)}`
            pen = true
          })
          const lastI = s.points.findLastIndex((p) => p.y !== null)
          return (
            <g key={s.name} className={`s${s.tone}`}>
              <path d={d} className="line" />
              {lastI >= 0 && <circle cx={X(lastI)} cy={Y(s.points[lastI].y!)} r="4.5" className="dot" />}
              {hot !== null && s.points[hot]?.y != null && <circle cx={X(hot)} cy={Y(s.points[hot].y!)} r="4.5" className="dot" />}
            </g>
          )
        })}
      </svg>
      {hot !== null && (
        <div className="tip" style={{ left: Math.min(w - 150, Math.max(0, X(hot) + (X(hot) > w / 2 ? -158 : 12))), top: 8 }}>
          <span>{labels[hot]?.x}</span>
          {series.map((s) => s.points[hot]?.y != null && (
            <span key={s.name} className="tip-row"><i className={`key s${s.tone}`} />{s.name}<b>{format(s.points[hot].y!)}</b></span>
          ))}
          {labels[hot]?.note && <span>{labels[hot].note}</span>}
        </div>
      )}
      {series.length > 1 && <div className="legend">{series.map((s) => <span key={s.name}><i className={`key s${s.tone}`} />{s.name}</span>)}</div>}
    </div>
  )
}

/** Evaluation over a game as White's win chance, with clickable plies. */
export function EvalGraph({ values, current, onPick, marks = [] }: { values: number[]; current: number; onPick: (ply: number) => void; marks?: { ply: number; tone: string; label: string }[] }) {
  const [w, ref] = useWidth()
  const [hot, setHot] = useState<number | null>(null)
  const H = 92
  const n = values.length
  const X = (i: number) => (n <= 1 ? w / 2 : (i / (n - 1)) * (w - 2) + 1)
  const Y = (v: number) => 4 + (1 - v / 100) * (H - 8)
  const at = (cx: number, el: Element) => Math.max(0, Math.min(n - 1, Math.round(((cx - el.getBoundingClientRect().left) / el.getBoundingClientRect().width) * (n - 1))))
  if (n < 2) return null
  const top = values.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join('')
  return (
    <div className="chart evalgraph" ref={ref}>
      <svg width={w} height={H} role="slider" aria-label="Evaluation graph: White's win chance by move" aria-valuemin={0} aria-valuemax={n - 1} aria-valuenow={current} aria-valuetext={`White ${values[current]?.toFixed(0) ?? 50}%`} tabIndex={0}
        onPointerMove={(e) => setHot(at(e.clientX, e.currentTarget))} onPointerLeave={() => setHot(null)} onClick={(e) => onPick(at(e.clientX, e.currentTarget))}>
        <rect width={w} height={H} className="black" rx="4" />
        <path d={`${top}L${X(n - 1)} ${H}L${X(0)} ${H}Z`} className="white" />
        <line x1="0" x2={w} y1={Y(50)} y2={Y(50)} className="mid" />
        {current >= 0 && current < n && <line x1={X(current)} x2={X(current)} y1="0" y2={H} className="now" />}
        {marks.map((m) => <circle key={m.ply} cx={X(m.ply)} cy={Y(values[m.ply])} r="4" className={`dot ${m.tone}`}><title>{m.label}</title></circle>)}
        {hot !== null && <circle cx={X(hot)} cy={Y(values[hot])} r="4" className="hot" />}
      </svg>
      {hot !== null && <div className="tip" style={{ left: Math.min(w - 130, Math.max(0, X(hot) + (X(hot) > w / 2 ? -132 : 10))), top: 6 }}><span>{hot === 0 ? 'Start' : `Move ${Math.ceil(hot / 2)}${hot % 2 ? ', White' : ', Black'}`}</span><span>White <b>{values[hot].toFixed(0)}%</b></span></div>}
    </div>
  )
}

export interface BarRow { label: string; value: number; text: string; detail?: string; muted?: boolean }
/** Horizontal bars for one measure; `max` fixes the scale. */
export function Bars({ rows, max }: { rows: BarRow[]; max?: number }) {
  const m = max ?? Math.max(...rows.map((r) => r.value), 1e-9)
  return (
    <ul className="bars">
      {rows.map((r) => (
        <li key={r.label} className={r.muted ? 'muted' : ''} title={r.detail}>
          <span className="bar-label">{r.label}</span>
          <span className="bar-track"><span className="bar-fill" style={{ width: `${Math.max(0, Math.min(100, (r.value / m) * 100))}%` }} /></span>
          <span className="bar-value">{r.text}</span>
          {r.detail && <span className="bar-detail">{r.detail}</span>}
        </li>
      ))}
    </ul>
  )
}
