import type { ChunkData, FarFieldData, InteriorData, MegaData } from '../core/types';
import type { Job } from './worker';
import WorldWorker from './worker?worker&inline';

type Result<J extends Job> = J extends { k: 'chunk' } ? ChunkData
  : J extends { k: 'interior' } ? InteriorData
  : J extends { k: 'mega' } ? MegaData
  : J extends { k: 'far' } ? FarFieldData
  : J extends { k: 'texture' } ? { a: Uint8Array; b: Uint8Array }
  : Uint8Array;

interface Task { id: number; job: Job; priority: number; resolve: (v: never) => void; reject: (e: Error) => void }

/** Small priority queue over a few workers. Falls back to idle-time generation on the main thread. */
export class WorkerPool {
  private workers: { w: Worker; busy: Task | null }[] = [];
  private queue: Task[] = [];
  private next = 1;
  private inline = false;
  private pumping = false;

  constructor(count: number) {
    try {
      for (let i = 0; i < count; i++) {
        const w = new WorldWorker();
        const slot = { w, busy: null as Task | null };
        w.onmessage = (e: MessageEvent<{ id: number; result?: never; error?: string }>) => {
          const t = slot.busy;
          slot.busy = null;
          if (t) e.data.error ? t.reject(new Error(e.data.error)) : t.resolve(e.data.result as never);
          this.pump();
        };
        w.onerror = (e) => {
          // The worker could not start (for example under a strict policy): carry on without it.
          e.preventDefault?.();
          const t = slot.busy;
          slot.busy = null;
          this.workers = this.workers.filter((s) => s !== slot);
          if (t) this.queue.unshift(t);
          if (this.workers.length === 0) this.inline = true;
          this.pump();
        };
        this.workers.push(slot);
      }
    } catch {
      this.inline = true;
    }
    if (!this.workers.length) this.inline = true;
  }

  get usingWorkers() { return !this.inline; }
  get pending() { return this.queue.length + this.workers.filter((w) => w.busy).length; }

  run<J extends Job>(job: J, priority = 0): Promise<Result<J>> {
    return new Promise((resolve, reject) => {
      this.queue.push({ id: this.next++, job, priority, resolve: resolve as never, reject });
      this.pump();
    });
  }

  private take(): Task | undefined {
    let b = -1;
    for (let i = 0; i < this.queue.length; i++) if (b < 0 || this.queue[i].priority < this.queue[b].priority) b = i;
    return b < 0 ? undefined : this.queue.splice(b, 1)[0];
  }

  private pump() {
    if (this.inline) {
      if (this.pumping || !this.queue.length) return;
      this.pumping = true;
      setTimeout(async () => {
        const { runJob } = await import('./worker');
        this.pumping = false;
        // A slice of each frame, so that the picture keeps moving.
        const until = performance.now() + 10;
        do {
          const t = this.take();
          if (!t) break;
          try { t.resolve(runJob(t.job) as never); } catch (e) { t.reject(e as Error); }
        } while (performance.now() < until);
        this.pump();
      }, 4);
      return;
    }
    for (const s of this.workers) {
      if (s.busy) continue;
      const t = this.take();
      if (!t) return;
      s.busy = t;
      s.w.postMessage({ id: t.id, job: t.job });
    }
  }

  /** Drop queued jobs of one kind that match. */
  cancel(match: (j: Job) => boolean) {
    this.queue = this.queue.filter((t) => { if (!match(t.job)) return true; t.reject(new Error('cancelled')); return false; });
  }

  dispose() {
    for (const s of this.workers) s.w.terminate();
    this.workers = [];
    this.queue = [];
  }
}
