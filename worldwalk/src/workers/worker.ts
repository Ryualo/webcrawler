import type { WorkerReply } from '@/core/workerPool';
import { tasks, type TaskName } from './tasks';

const scope = self as unknown as DedicatedWorkerGlobalScope;

/** Hands typed-array buffers over instead of copying them. */
function buffersIn(value: unknown, found = new Set<ArrayBuffer>(), depth = 0): Set<ArrayBuffer> {
  if (ArrayBuffer.isView(value)) found.add(value.buffer as ArrayBuffer);
  else if (depth < 4 && Array.isArray(value)) {
    if (typeof value[0] === 'object') for (const v of value) buffersIn(v, found, depth + 1);
  } else if (depth < 4 && value && typeof value === 'object') {
    for (const v of Object.values(value)) buffersIn(v, found, depth + 1);
  }
  return found;
}

scope.onmessage = (event: MessageEvent<{ id: number; name: TaskName; args: unknown[] }>) => {
  const { id, name, args } = event.data;
  let reply: WorkerReply;
  let transfer: Transferable[] = [];
  try {
    const value = (tasks[name] as (...a: unknown[]) => unknown)(...args);
    if (name === 'buildChunk') transfer = [...buffersIn(value)];
    else if (name === 'drawNightTile') transfer = [value as ImageBitmap];
    reply = { id, value };
  } catch (error) {
    reply = { id, error: error instanceof Error ? error.message : String(error) };
  }
  scope.postMessage(reply, transfer);
};
