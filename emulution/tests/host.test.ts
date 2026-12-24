import test from "node:test";
import assert from "node:assert/strict";
import { Host } from "../src/host/host.ts";
import type { Reply } from "../src/host/protocol.ts";
import { ITEM, ROW } from "../src/host/protocol.ts";
import { fingerprint, spec } from "./helpers.ts";

async function make(seed = "host") {
  const got: Reply[] = [], host = new Host((r) => got.push(r), async () => []);
  await host.handle({ type: "create", spec: spec(seed), config: { maxOrganisms: 120, maxItems: 500 }, founders: "primordial" });
  return { host, got };
}
test("evolution does not depend on the frame rate", async () => {
  const prints: string[] = [];
  for (const fps of [15, 30, 60, 144]) {
    const { host } = await make();
    while (host.sim!.tick < 300) host.advance(1000 / fps, 1e9);
    assert.equal(host.sim!.tick, 300);
    prints.push(fingerprint(host.sim!));
  }
  assert.equal(new Set(prints).size, 1, prints.join(" "));
});
test("speed multiplies world time, pause stops it, and an overload is reported instead of piling up", async () => {
  const { host } = await make();
  await host.handle({ type: "speed", value: 9 });
  for (let i = 0; i < 100; i++) host.advance(20, 1e9);
  assert.ok(Math.abs(host.sim!.time - 18) < 0.3, `${host.sim!.time}`);
  await host.handle({ type: "pause", value: true });
  const t = host.sim!.tick;
  host.advance(500);
  assert.equal(host.sim!.tick, t);
  await host.handle({ type: "pause", value: false });
  await host.handle({ type: "speed", value: 60 });
  for (let i = 0; i < 40; i++) host.advance(50, 0); // a device that manages one step per call
  assert.ok(host.achieved < 10);
});
test("commands: inspect, export, insert, edit, save and load", async () => {
  const { host, got } = await make("cmd");
  for (let i = 0; i < 200; i++) { host.advance(100, 1e9); await host.handle({ type: "ack" }); }
  const id = host.sim!.id[host.sim!.active[0]];
  await host.handle({ type: "inspect", id });
  const seen = got.findLast((r) => r.type === "inspect");
  assert.ok(seen?.type === "inspect" && seen.data?.id === id && seen.data.dna.length === 120 && seen.data.inputs.length === 42);
  const gene = (await host.handle({ type: "gene", id })) as { text: string };
  const n = host.sim!.n;
  assert.equal(await host.handle({ type: "insert", gene: gene.text, x: 700, y: 700, count: 3 }), 3);
  assert.equal(host.sim!.n, n + 3);
  await host.handle({ type: "edit", edit: { op: "lower", x: 700, y: 700, r: 100 } });
  const { bytes } = (await host.handle({ type: "save" })) as { bytes: Uint8Array };
  const other = await make("x");
  await other.host.handle({ type: "load", bytes });
  assert.equal(fingerprint(other.host.sim!), fingerprint(host.sim!));
  const frame = got.findLast((r) => r.type === "frame")!;
  assert.ok(frame.type === "frame" && frame.frame.rows.length === frame.frame.count * ROW);
  for (let i = 1; i < frame.frame.count; i++) assert.ok(frame.frame.rows[i * ROW] > frame.frame.rows[(i - 1) * ROW], "rows ascend by id");
  const items = got.findLast((r) => r.type === "frame" && r.items);
  assert.ok(items?.type === "frame" && items.items!.data.length === items.items!.count * ITEM);
  await assert.rejects(host.handle({ type: "insert", gene: "{}", x: 0, y: 0, count: 1 }), /not a \.gene/);
});
test("a release always succeeds, even in a full world", async () => {
  const { host } = await make("full");
  const s = host.sim!;
  while (s.n < s.cap) { const [x, y] = s.randomLand(); s.spawn(s.genomeOf(s.active[0]), x, y); }
  const { text } = (await host.handle({ type: "gene", id: s.id[s.active[0]] })) as { text: string };
  assert.equal(await host.handle({ type: "insert", gene: text, x: 800, y: 800, count: 3 }), 3);
  assert.equal(s.n, s.cap);
  assert.equal(new Set(Array.from(s.active.subarray(0, s.n))).size, s.n);
  s.run(5);
});
