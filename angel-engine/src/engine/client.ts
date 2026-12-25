/** Promise-based access to one engine instance, with a job queue, cancellation and recovery. */
import { parseInfo, type InfoLine } from './protocol'
import type { Transport, TransportFactory } from './transport'
import type { Analysis, Insight, MatchResult, MoveFacts, SearchOptions, TrainingGame, TuneResult } from './types'

interface Job {
  id: number
  lines: string[]
  onLine: (line: string) => void
  resolve: () => void
  reject: (e: Error) => void
  started: boolean
  cancelled: boolean
}

export class EngineError extends Error {}

export class EngineClient {
  private t: Transport | null = null
  private ready = false
  private queue: Job[] = []
  private nextId = 1
  private crashes = 0
  private weights: string | null = null

  constructor(private make: TransportFactory, private hashMb = 16) {}

  private boot() {
    const t = this.make()
    this.t = t
    this.ready = false
    t.onMessage = (m) => {
      if (m.type === 'ready') {
        this.ready = true
        // Configuration survives a worker replacement because it is replayed here.
        t.run(0, [`setoption name Hash value ${this.hashMb}`, ...(this.weights ? [`angel weights load ${this.weights}`] : [])])
        this.pump()
      } else if (m.type === 'line') {
        const j = this.queue[0]
        if (j?.id === m.id) j.onLine(m.line)
      } else if (m.type === 'done') {
        if (this.queue[0]?.id === m.id) {
          this.crashes = 0
          this.queue.shift()!.resolve()
          this.pump()
        }
      } else {
        this.crash(m.message)
      }
    }
  }
  private crash(message: string) {
    this.t?.dispose()
    this.t = null
    // Only the running job is lost; a second crash in a row fails everything.
    const failed = ++this.crashes > 1 ? this.queue.splice(0) : this.queue.splice(0, 1)
    failed.forEach((j) => j.reject(new EngineError(`The engine stopped: ${message}`)))
    if (this.queue.length) this.pump()
  }
  private pump() {
    if (!this.queue.length) return
    if (!this.t) return this.boot()
    const j = this.queue[0]
    if (!this.ready || j.started) return
    j.started = true
    this.t.run(j.id, j.lines)
  }

  /** Queues protocol lines and resolves when the engine has processed all of them. */
  run(lines: string[], onLine: (line: string) => void = () => {}, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
      let error: string | null = null
      const j: Job = {
        id: this.nextId++,
        lines,
        onLine: (l) => {
          if (l.startsWith('angel error ')) error = l.slice(12)
          else if (l.startsWith('info string error: ')) error = l.slice(19)
          else onLine(l)
        },
        resolve: () => {
          signal?.removeEventListener('abort', abort)
          if (error) reject(new EngineError(error))
          else resolve()
        },
        reject,
        started: false,
        cancelled: false,
      }
      const abort = () => this.cancel(j)
      signal?.addEventListener('abort', abort, { once: true })
      this.queue.push(j)
      this.pump()
    })
  }

  private cancel(j: Job) {
    if (j.cancelled || !this.queue.includes(j)) return
    j.cancelled = true
    if (!j.started) {
      this.queue.splice(this.queue.indexOf(j), 1)
      j.reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    if (this.t!.cancel(j.id)) return // the engine finishes the job with what it has
    // No shared memory: end the search by replacing the worker, keeping the results so far.
    this.t!.dispose()
    this.t = null
    this.queue.shift()
    j.resolve()
    this.pump()
  }

  /**
   * Searches a position. When aborted while running it resolves with the best result so far
   * (possibly without lines); when aborted while still queued it rejects with AbortError.
   */
  async analyse(fen: string, o: SearchOptions = {}): Promise<Analysis> {
    const lines: InfoLine[] = []
    const out: Analysis = { fen, lines: [], depth: 0, nodes: 0, nps: 0, timeMs: 0 }
    const want = o.multipv ?? 1
    const position = o.history
      ? `position fen ${o.history.start}${o.history.moves.length ? ` moves ${o.history.moves.join(' ')}` : ''}`
      : `position fen ${fen}`
    const go = [
      'go',
      o.depth ? `depth ${o.depth}` : '',
      o.nodes ? `nodes ${Math.round(o.nodes)}` : '',
      o.movetime ? `movetime ${Math.round(o.movetime)}` : '',
      !o.depth && !o.nodes && !o.movetime ? 'infinite' : '',
      o.searchmoves?.length ? `searchmoves ${o.searchmoves.join(' ')}` : '',
    ].filter(Boolean).join(' ')
    await this.run([`setoption name MultiPV value ${want}`, position, go], (text) => {
      const i = parseInfo(text)
      if (!i) return
      if (i.multipv === 1) lines.length = 0
      lines[i.multipv - 1] = i
      const f = lines[0]
      if (!f) return
      Object.assign(out, { lines: [...lines], depth: f.depth, nodes: i.nodes, nps: i.nps, timeMs: i.timeMs })
      o.onUpdate?.({ ...out })
    }, o.signal)
    return out
  }

  private async json<T>(tag: string, lines: string[], signal?: AbortSignal): Promise<T> {
    let v: T | undefined
    await this.run(lines, (l) => {
      if (l.startsWith(`angel ${tag} `)) v = JSON.parse(l.slice(tag.length + 7))
    }, signal)
    if (v === undefined) throw new EngineError(`no ${tag} reply`)
    return v
  }
  insight(fen: string, signal?: AbortSignal) {
    return this.json<Insight>('insight', [`position fen ${fen}`, 'angel insight'], signal)
  }
  facts(fen: string, uci: string, signal?: AbortSignal) {
    return this.json<MoveFacts>('motifs', [`position fen ${fen}`, `angel motifs ${uci}`], signal)
  }
  newGame() {
    return this.run(['ucinewgame'])
  }

  // Weights and learning --------------------------------------------------------------------
  private async text(line: string): Promise<string> {
    let v = ''
    await this.run([line], (l) => {
      if (l.startsWith('angel weights ')) v = l.slice(14)
    })
    return v
  }
  getWeights() {
    return this.text('angel weights get')
  }
  async setWeights(source: 'shipped' | 'handwritten' | { text: string }) {
    if (typeof source === 'string') {
      await this.run([`angel weights ${source}`])
      this.weights = source === 'shipped' ? null : await this.getWeights()
    } else {
      const flat = source.text.trim().replace(/\n/g, ';')
      await this.run([`angel weights load ${flat}`])
      this.weights = flat
    }
  }
  trainReset() {
    return this.run(['angel train reset'])
  }
  trainGame(nodes: number, seed: number) {
    return this.json<TrainingGame>('game', [`angel train game nodes ${nodes} seed ${seed}`])
  }
  async trainTune(epochs: number, onEpoch: (e: { epoch: number; train: number; holdout: number }) => void) {
    let v: TuneResult | undefined
    await this.run([`angel train tune epochs ${epochs}`], (l) => {
      if (l.startsWith('angel epoch ')) onEpoch(JSON.parse(l.slice(12)))
      if (l.startsWith('angel tuned ')) v = JSON.parse(l.slice(12))
    })
    return v!
  }
  trainMatch(nodes: number, seed: number) {
    return this.json<MatchResult>('match', [`angel train match nodes ${nodes} seed ${seed}`])
  }
  candidateWeights() {
    return this.text('angel train candidate')
  }

  dispose() {
    this.t?.dispose()
    this.t = null
    this.queue.splice(0).forEach((j) => j.reject(new DOMException('Aborted', 'AbortError')))
  }
}
