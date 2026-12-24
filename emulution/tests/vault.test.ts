import test from "node:test";
import assert from "node:assert/strict";
import { MAX_BYTES, handleVault, type Blobs } from "../netlify/lib/handler.ts";
import { Vault, makeKey, validKey } from "../src/persist/vault.ts";

function server() {
  const m = new Map<string, { data: ArrayBuffer; updated: number }>();
  const blobs: Blobs = {
    get: async (k) => m.get(k)?.data ?? null, set: async (k, data, updated) => { m.set(k, { data, updated }); }, delete: async (k) => { m.delete(k); },
    list: async (p) => [...m].filter(([k]) => k.startsWith(p)).map(([key, v]) => ({ key, updated: v.updated, size: v.data.byteLength })),
  };
  globalThis.fetch = ((u: string, init?: RequestInit) => handleVault(new Request(u, init), blobs)) as typeof fetch;
  return m;
}
const BASE = "https://example.test/api/vault";

test("vault keys are random, checked, and typed forgivingly", () => {
  const k = makeKey();
  assert.match(k, /^([A-Z2-9]{5}-){4}[A-Z2-9]{5}$/);
  assert.notEqual(k, makeKey());
  assert.ok(validKey(k.toLowerCase().replaceAll("-", " ")));
  assert.ok(!validKey("hello"));
});
test("a world survives the trip; other keys and the server cannot read it", async () => {
  const m = server(), key = makeKey(), a = await Vault.open(key, BASE), bytes = crypto.getRandomValues(new Uint8Array(5000));
  await a.put("world001", { name: "tidepool" }, bytes, 123);
  assert.deepEqual((await a.list()).map((e) => [e.id, e.updated]), [["world001", 123]]);
  const back = await (await Vault.open(key, BASE)).get<{ name: string }>("world001");
  assert.deepEqual(back.bytes, bytes); assert.equal(back.meta.name, "tidepool");
  const other = await Vault.open(makeKey(), BASE);
  assert.deepEqual(await other.list(), []);
  await assert.rejects(other.get("world001"), /Not found/);
  const [path, held] = [...m][0];
  assert.ok(!Buffer.from(held.data).includes("tidepool") && !path.includes(key));
  new Uint8Array(held.data)[60] ^= 1;
  await assert.rejects(a.get("world001"), /damaged/);
});
test("the vault refuses strangers, odd names, floods and oversized uploads", async () => {
  server();
  const call = (path: string, init?: RequestInit) => fetch(`${BASE}${path}`, init), auth = { authorization: `Bearer ${"a".repeat(64)}` };
  assert.equal((await call("/world001")).status, 401);
  assert.equal((await call("/world001", { headers: { authorization: "Bearer ../x" } })).status, 401);
  assert.equal((await call("/..%2Fx", { headers: auth })).status, 400);
  assert.equal((await call("/world001", { method: "PUT", headers: auth, body: new Uint8Array(MAX_BYTES + 1) })).status, 413);
  for (let i = 0; i < 24; i++) assert.equal((await call(`/world${100 + i}?updated=1`, { method: "PUT", headers: auth, body: new Uint8Array(50) })).status, 200);
  assert.equal((await call("/world999?updated=1", { method: "PUT", headers: auth, body: new Uint8Array(50) })).status, 507);
  assert.equal((await call("/world100?updated=2", { method: "PUT", headers: auth, body: new Uint8Array(50) })).status, 200);
});
