/** Game tree with variations, comments and annotation glyphs; reads and writes PGN. */
import { Chess, DEFAULT_POSITION, validateFen } from 'chess.js'
import { gameEnd, play } from './chess'

export interface TreeNode {
  id: number
  parent: number | null
  children: number[]
  uci: string
  san: string
  fen: string
  comment: string
  /** "!", "?", "!!", "??", "!?", "?!" or "". */
  glyph: string
}
export interface GameTree {
  nodes: Record<number, TreeNode>
  root: number
  next: number
  headers: Record<string, string>
}
const GLYPHS = ['!', '?', '!!', '??', '!?', '?!']

export function newTree(start = DEFAULT_POSITION, headers: Record<string, string> = {}): GameTree {
  const ok = validateFen(start)
  if (!ok.ok) throw new Error(ok.error ?? 'Invalid FEN')
  return { nodes: { 0: { id: 0, parent: null, children: [], uci: '', san: '', fen: new Chess(start).fen(), comment: '', glyph: '' } }, root: 0, next: 1, headers }
}
/** Adds a move below `at` (or finds it if it already exists). Returns null when illegal. */
export function addMove(t: GameTree, at: number, uci: string): { tree: GameTree; id: number } | null {
  const p = t.nodes[at]
  const old = p.children.find((c) => t.nodes[c].uci === uci)
  if (old !== undefined) return { tree: t, id: old }
  const c = new Chess(p.fen)
  const m = play(c, uci)
  if (!m) return null
  const id = t.next
  const node: TreeNode = { id, parent: at, children: [], uci: m.lan, san: m.san, fen: c.fen(), comment: '', glyph: '' }
  return { tree: { ...t, next: id + 1, nodes: { ...t.nodes, [id]: node, [at]: { ...p, children: [...p.children, id] } } }, id }
}
export function editNode(t: GameTree, id: number, patch: Partial<Pick<TreeNode, 'comment' | 'glyph'>>): GameTree {
  return { ...t, nodes: { ...t.nodes, [id]: { ...t.nodes[id], ...patch } } }
}
export function removeNode(t: GameTree, id: number): GameTree {
  const n = t.nodes[id]
  if (n.parent === null) return t
  const nodes = { ...t.nodes }
  const kill = (i: number) => {
    nodes[i].children.forEach(kill)
    delete nodes[i]
  }
  kill(id)
  nodes[n.parent] = { ...nodes[n.parent], children: nodes[n.parent].children.filter((c) => c !== id) }
  return { ...t, nodes }
}
/** Makes the variation through `id` the main continuation of its branch point. */
export function promote(t: GameTree, id: number): GameTree {
  let n = t.nodes[id]
  while (n.parent !== null && t.nodes[n.parent].children[0] === n.id) n = t.nodes[n.parent]
  if (n.parent === null) return t
  const p = t.nodes[n.parent]
  return { ...t, nodes: { ...t.nodes, [p.id]: { ...p, children: [n.id, ...p.children.filter((c) => c !== n.id)] } } }
}
/** Path from the root (exclusive) to a node. */
export function pathTo(t: GameTree, id: number): TreeNode[] {
  const out: TreeNode[] = []
  for (let n = t.nodes[id]; n.parent !== null; n = t.nodes[n.parent]) out.unshift(n)
  return out
}
export function mainline(t: GameTree, from = t.root): TreeNode[] {
  const out: TreeNode[] = []
  for (let n = t.nodes[from]; n.children.length; ) out.push((n = t.nodes[n.children[0]]))
  return out
}
export function treeFrom(start: string, moves: string[], headers: Record<string, string> = {}): GameTree {
  let t = newTree(start, headers)
  let at = 0
  for (const m of moves) {
    const r = addMove(t, at, m)
    if (!r) break
    t = r.tree
    at = r.id
  }
  return t
}

const esc = (s: string) => s.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()
export function toPgn(t: GameTree): string {
  const start = t.nodes[t.root].fen
  const line = mainline(t)
  const end = gameEnd(new Chess(line.at(-1)?.fen ?? start))
  const result = t.headers.Result ?? (end.over ? (end.result === 1 ? '1-0' : end.result === 0 ? '0-1' : '1/2-1/2') : '*')
  const h: Record<string, string> = { Event: 'Angel Engine', Site: '?', Date: '????.??.??', Round: '?', White: '?', Black: '?', ...t.headers, Result: result }
  if (start !== DEFAULT_POSITION) Object.assign(h, { SetUp: '1', FEN: start })
  const write = (id: number, force: boolean): string => {
    const p = t.nodes[id]
    if (!p.children.length) return ''
    const [first, ...alts] = p.children
    const f = p.fen.split(' ')
    const num = f[1] === 'w' ? `${f[5]}. ` : force ? `${f[5]}... ` : ''
    const move = (c: number, n: string) => {
      const x = t.nodes[c]
      return `${n}${x.san}${x.glyph}${x.comment ? ` {${esc(x.comment)}}` : ''}`
    }
    let s = move(first, num)
    const always = `${f[5]}${f[1] === 'w' ? '.' : '...'} `
    for (const a of alts) s += ` (${`${move(a, always)} ${write(a, t.nodes[a].comment !== '')}`.trim()})`
    const rest = write(first, alts.length > 0 || t.nodes[first].comment !== '')
    return rest ? `${s} ${rest}` : s
  }
  const root = t.nodes[t.root].comment
  const body = `${root ? `{${esc(root)}} ` : ''}${write(t.root, true)} ${result}`.trim()
  const wrapped = body.replace(/(.{1,78})(\s+|$)/g, '$1\n').trim()
  return `${Object.entries(h).map(([k, v]) => `[${k} "${v.replace(/["\\]/g, '\\$&').replace(/\s+/g, ' ')}"]`).join('\n')}\n\n${wrapped}\n`
}

const NAG: Record<string, string> = { $1: '!', $2: '?', $3: '!!', $4: '??', $5: '!?', $6: '?!' }
/** Reads the first game of a PGN text, including variations, comments and NAGs. */
export function fromPgn(text: string): GameTree {
  const headers: Record<string, string> = {}
  const src = text.replace(/\r/g, '').trim()
  let body = src
  const head = /^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*/
  for (let m = head.exec(body); m; m = head.exec(body)) {
    headers[m[1]] = m[2].replace(/\\(.)/g, '$1')
    body = body.slice(m[0].length)
  }
  let t = newTree(headers.FEN || DEFAULT_POSITION, headers)
  const tokens = body.match(/\{[^}]*\}|;[^\n]*|\$\d+|\(|\)|\[\w+\s+"|[^\s(){};]+/g) ?? []
  let at = 0
  const stack: number[] = []
  let count = 0
  for (const tok of tokens) {
    if (/^\[\w+\s+"$/.test(tok) || (stack.length === 0 && /^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok))) {
      if (!/^\[/.test(tok)) t.headers.Result ??= tok
      break
    }
    if (tok[0] === '{' || tok[0] === ';') {
      const c = tok.replace(/^[{;]|\}$/g, '').replace(/\[%[^\]]*\]/g, '').replace(/\s+/g, ' ').trim()
      if (c) t = editNode(t, at, { comment: [t.nodes[at].comment, c].filter(Boolean).join(' ') })
    } else if (tok[0] === '$') {
      if (NAG[tok]) t = editNode(t, at, { glyph: NAG[tok] })
    } else if (tok === '(') {
      const p = t.nodes[at].parent
      if (p === null) throw new Error('A variation starts before any move.')
      stack.push(at)
      at = p
    } else if (tok === ')') {
      const b = stack.pop()
      if (b === undefined) throw new Error('Unbalanced ")" in the PGN.')
      at = b
    } else {
      const raw = tok.replace(/^\d+\.*/, '').replace(/^\.+/, '')
      if (!raw || /^\d+$/.test(raw)) continue
      const glyph = /[!?]+$/.exec(raw)?.[0] ?? ''
      const san = raw.replace(/[!?]+$/, '').replace(/0/g, (z) => (/^0-0/.test(raw) ? 'O' : z))
      const c = new Chess(t.nodes[at].fen)
      let mv
      try {
        mv = c.move(san)
      } catch {
        throw new Error(`"${tok}" is not a legal move after ${t.nodes[at].san || 'the start position'}.`)
      }
      const r = addMove(t, at, mv.lan)!
      t = r.tree
      at = r.id
      count++
      if (GLYPHS.includes(glyph)) t = editNode(t, at, { glyph })
    }
  }
  if (!count && !headers.FEN) throw new Error('No moves were found in this PGN.')
  return t
}
