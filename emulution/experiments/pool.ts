// Runs exported functions of a module on all cores. Each job is independent and seeded, so results do not
// depend on scheduling.
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { availableParallelism } from "node:os";

export async function parallel<T>(module: string, jobs: { fn: string; args: unknown[] }[], threads = availableParallelism()): Promise<T[]> {
  const out = new Array<T>(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(threads, jobs.length) }, () => new Promise<void>((ok, fail) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { module } });
    const feed = () => { if (next < jobs.length) { const i = next++; w.postMessage({ i, ...jobs[i] }); } else { void w.terminate(); ok(); } };
    w.on("message", (m) => { out[m.i] = m.value; feed(); });
    w.on("error", fail);
    feed();
  })));
  return out;
}
if (!isMainThread && workerData?.module) {
  const mod = await import(workerData.module);
  parentPort!.on("message", async (m) => parentPort!.postMessage({ i: m.i, value: await mod[m.fn](...m.args) }));
}
