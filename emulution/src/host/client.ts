// The page's handle on the simulation. Uses a Web Worker; without one, runs the same Host in small slices.
import type { Command, Reply } from "./protocol.ts";

type Listener = (r: Reply) => void;
export class Client {
  threaded = false;
  private calls = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>();
  private next = 2;
  private post: (c: Command, call: number) => void = () => {};
  private listener: Listener;
  private base = new URL("./", document.baseURI).href;

  constructor(listener: Listener) { this.listener = listener; }

  async start(): Promise<void> {
    try {
      const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
      await new Promise<void>((ok, fail) => { w.onerror = (e) => fail(new Error(e.message)); w.onmessage = () => ok(); w.postMessage({ call: 1, command: { type: "ack" }, base: this.base }); setTimeout(() => fail(new Error("no answer")), 8000); });
      w.onerror = (e) => console.error("simulation worker:", e.message);
      w.onmessage = (e) => this.receive(e.data);
      this.post = (command, call) => w.postMessage({ call, command, base: this.base }, command.type === "load" ? [command.bytes.buffer as ArrayBuffer] : []);
      this.threaded = true;
    } catch { await this.startInline(); }
  }

  private async startInline() {
    const { Host } = await import("./host.ts");
    const host = new Host((r) => this.receive(r), async () => { const r = await fetch(new URL("ancestors.json", this.base)); return r.ok ? ((await r.json()) as unknown[]).map((g) => JSON.stringify(g)) : []; });
    this.post = (c, call) => void host.handle(c).then((value) => call && this.receive({ type: "result", call, value }), (e) => this.receive({ type: "result", call, error: e.message }));
    let last = performance.now();
    setInterval(() => { const now = performance.now(); host.advance(now - last, 6); last = now; }, 16);
  }

  private receive(r: Reply) {
    if (r.type === "result") {
      const c = this.calls.get(r.call);
      this.calls.delete(r.call);
      if (r.error) c ? c.fail(new Error(r.error)) : console.error(r.error);
      else c?.ok(r.value);
      return;
    }
    if (r.type === "frame") this.post({ type: "ack" }, 0);
    this.listener(r);
  }
  tell(c: Command) { this.post(c, 0); }
  ask<T = unknown>(c: Command): Promise<T> { return new Promise((ok, fail) => { const n = this.next++; this.calls.set(n, { ok, fail }); this.post(c, n); }); }
}
