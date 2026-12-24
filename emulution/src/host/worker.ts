import { Host } from "./host.ts";
import type { Command } from "./protocol.ts";

const scope = self as unknown as DedicatedWorkerGlobalScope;
let ancestorsText: Promise<string[]> | null = null;
let base = "";
const host = new Host(
  (r, t) => scope.postMessage(r, t ?? []),
  () => (ancestorsText ??= fetch(new URL("ancestors.json", base)).then((r) => (r.ok ? r.json() : [])).then((a: unknown[]) => a.map((g) => JSON.stringify(g)))),
);
scope.onmessage = async (e: MessageEvent<{ call: number; command: Command; base: string }>) => {
  base = e.data.base;
  try { const value = await host.handle(e.data.command); if (e.data.call) scope.postMessage({ type: "result", call: e.data.call, value }); }
  catch (err) { scope.postMessage({ type: "result", call: e.data.call, error: err instanceof Error ? err.message : String(err) }); }
};
let last = performance.now();
const loop = () => {
  const now = performance.now();
  host.advance(now - last, 30);
  last = now;
  setTimeout(loop, host.speed > 9 ? 0 : 12);
};
loop();
