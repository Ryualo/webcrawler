import { getStore } from "@netlify/blobs";
import { handleVault, type Blobs } from "../lib/handler.ts";

// Size and date are part of the blob's key-value metadata; listing reads it per entry (at most 24).
const store = (): Blobs => {
  const s = getStore({ name: "vault", consistency: "strong" });
  return {
    get: (key) => s.get(key, { type: "arrayBuffer" }),
    set: async (key, data, updated) => { await s.set(key, data, { metadata: { updated, size: data.byteLength } }); },
    delete: (key) => s.delete(key),
    list: async (prefix) => Promise.all((await s.list({ prefix })).blobs.map(async (b) => {
      const m = (await s.getMetadata(b.key))?.metadata as { updated?: number; size?: number } | undefined;
      return { key: b.key, updated: m?.updated ?? 0, size: m?.size ?? 0 };
    })),
  };
};
export default (req: Request) => handleVault(req, store());
export const config = { path: ["/api/vault", "/api/vault/*"], rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ["ip", "domain"] } };
