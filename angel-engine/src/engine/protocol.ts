/** Parsing of the engine's UCI output. */
import { MATE_SCORE, type Line } from './types'

export interface InfoLine extends Line {
  multipv: number
  nodes: number
  nps: number
  timeMs: number
}

export function parseInfo(text: string): InfoLine | null {
  if (!text.startsWith('info depth')) return null
  const t = text.split(' ')
  const num = (k: string) => Number(t[t.indexOf(k) + 1])
  const s = t.indexOf('score')
  const p = t.indexOf('pv')
  if (s < 0 || p < 0) return null
  const v = Number(t[s + 2])
  const mate = t[s + 1] === 'mate' ? v : null
  const pv = t.slice(p + 1)
  return {
    uci: pv[0],
    pv,
    mate,
    score: mate === null ? v : v > 0 ? MATE_SCORE - v : -MATE_SCORE - v,
    depth: num('depth'),
    multipv: num('multipv'),
    nodes: num('nodes'),
    nps: num('nps'),
    timeMs: num('time'),
  }
}

export const isMate = (score: number) => Math.abs(score) > MATE_SCORE - 1000

/** "+0.34", "#3", "#-2" from a score already oriented to the wanted side. */
export function formatScore(score: number): string {
  if (isMate(score)) {
    const n = MATE_SCORE - Math.abs(score)
    return score > 0 ? `#${n}` : `#-${n}`
  }
  const v = score / 100
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}`
}
