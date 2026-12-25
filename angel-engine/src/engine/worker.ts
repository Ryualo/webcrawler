/// <reference lib="webworker" />
import { loadCore, type AngelCore } from './core'
import type { FromWorker, ToWorker } from './transport'

let core: AngelCore | null = null
let flag: Int32Array | null = null
let job = 0

const send = (m: FromWorker) => postMessage(m)

onmessage = async ({ data }: MessageEvent<ToWorker>) => {
  try {
    if (data.type === 'init') {
      flag = data.stop ? new Int32Array(data.stop) : null
      core = await loadCore(data.module, {
        onLine: (line) => send({ type: 'line', id: job, line }),
        // The flag holds the highest cancelled job id, so a late cancel never hits the next job.
        shouldStop: () => flag !== null && Atomics.load(flag, 0) >= job,
      })
      send({ type: 'ready' })
      return
    }
    job = data.id
    for (const l of data.lines) core!.command(l)
    send({ type: 'done', id: data.id })
  } catch (e) {
    send({ type: 'crash', message: String(e) })
  }
}
