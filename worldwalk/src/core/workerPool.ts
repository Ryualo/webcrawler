import { tasks, type TaskArgs, type TaskName, type TaskResult } from '@/workers/tasks';
import { cancelled, throwIfAborted } from './errors';

interface Job {
  id: number;
  name: TaskName;
  args: unknown[];
  transfer: Transferable[];
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  signal?: AbortSignal;
}

export interface WorkerReply {
  id: number;
  value?: unknown;
  error?: string;
}

/**
 * Runs heavy, pure tasks off the main thread. When workers are unavailable the
 * same functions run inline, so nothing depends on worker support.
 */
export class WorkerPool {
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private readonly queue: Job[] = [];
  private readonly running = new Map<number, { job: Job; worker: Worker }>();
  private nextId = 1;
  private broken: boolean;

  constructor(private size = 2) {
    this.broken = typeof Worker === 'undefined';
  }

  /** Fewer workers on weaker devices; extra ones retire once idle. */
  resize(size: number): void {
    this.size = Math.max(1, size);
    while (this.workers.length > this.size && this.idle.length) this.retire(this.idle.pop()!);
  }

  run<N extends TaskName>(name: N, args: TaskArgs<N>, options: { signal?: AbortSignal; transfer?: Transferable[] } = {}): Promise<TaskResult<N>> {
    throwIfAborted(options.signal);
    if (this.broken) return this.inline(name, args);
    return new Promise((resolve, reject) => {
      const job: Job = { id: this.nextId++, name, args, transfer: options.transfer ?? [], resolve: resolve as (v: unknown) => void, reject, signal: options.signal };
      options.signal?.addEventListener('abort', () => this.drop(job), { once: true });
      this.queue.push(job);
      this.pump();
    });
  }

  dispose(): void {
    for (const w of this.workers) w.terminate();
    this.workers = [];
    this.idle = [];
    for (const { job } of this.running.values()) job.reject(cancelled());
    for (const job of this.queue) job.reject(cancelled());
    this.running.clear();
    this.queue.length = 0;
  }

  private async inline<N extends TaskName>(name: N, args: TaskArgs<N>): Promise<TaskResult<N>> {
    await new Promise((r) => setTimeout(r)); // let the UI paint between jobs
    return (tasks[name] as (...a: unknown[]) => unknown)(...args) as TaskResult<N>;
  }

  private drop(job: Job): void {
    const i = this.queue.indexOf(job);
    if (i >= 0) this.queue.splice(i, 1);
    // A running task finishes in the background; its result is ignored.
    job.reject(cancelled());
  }

  private pump(): void {
    while (this.queue.length) {
      const worker = this.idle.pop() ?? (this.workers.length < this.size ? this.spawn() : null);
      if (!worker) return;
      const job = this.queue.shift()!;
      this.running.set(job.id, { job, worker });
      worker.postMessage({ id: job.id, name: job.name, args: job.args }, job.transfer);
    }
  }

  private spawn(): Worker {
    const worker = new Worker(new URL('../workers/worker.ts', import.meta.url), { type: 'module' });
    this.workers.push(worker);
    worker.onmessage = (event: MessageEvent<WorkerReply>) => {
      const entry = this.running.get(event.data.id);
      this.running.delete(event.data.id);
      if (this.workers.length > this.size) this.retire(worker);
      else this.idle.push(worker);
      if (entry) {
        if (event.data.error !== undefined) entry.job.reject(new Error(event.data.error));
        else entry.job.resolve(event.data.value);
      }
      this.pump();
    };
    worker.onerror = () => {
      // The worker script itself failed to load or crashed: fall back to the main thread.
      this.broken = true;
      const stranded = [...[...this.running.values()].map((r) => r.job), ...this.queue.splice(0)];
      this.running.clear();
      for (const w of this.workers) w.terminate();
      this.workers = [];
      this.idle = [];
      for (const job of stranded) this.inline(job.name, job.args as never).then(job.resolve, job.reject);
    };
    return worker;
  }

  private retire(worker: Worker): void {
    worker.terminate();
    this.workers = this.workers.filter((w) => w !== worker);
  }
}
