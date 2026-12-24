// The vault's request handling, separate from Netlify so that tests can run it with an in-memory store.
export interface Blobs {
  get(key: string): Promise<ArrayBuffer | null>;
  set(key: string, data: ArrayBuffer, updated: number): Promise<void>;
  delete(key: string): Promise<void>;
  list(prefix: string): Promise<{ key: string; updated: number; size: number }[]>;
}
export const MAX_BYTES = 5_500_000; // Netlify caps function requests at 6 MB
export const MAX_ENTRIES = 24;
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function handleVault(req: Request, blobs: Blobs): Promise<Response> {
  const url = new URL(req.url), id = url.pathname.replace(/^\/api\/vault\/?/, ""), room = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!room) return !id && req.method === "GET" && !req.headers.has("authorization") ? json({ vault: 1 }) : json({ error: "A vault key is needed." }, 401);
  if (!id) return req.method === "GET" ? json({ entries: (await blobs.list(`${room}/`)).map((b) => ({ id: b.key.slice(room.length + 1), updated: b.updated, size: b.size })) }) : json({ error: "Not allowed." }, 405);
  if (!/^[a-z0-9]{6,32}$/.test(id)) return json({ error: "Bad id." }, 400);
  const key = `${room}/${id}`;
  if (req.method === "GET") {
    const data = await blobs.get(key);
    return data ? new Response(data, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store" } }) : json({ error: "Not found." }, 404);
  }
  if (req.method === "DELETE") { await blobs.delete(key); return json({ ok: true }); }
  if (req.method === "PUT") {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) return json({ error: "Too large." }, 413);
    const data = await req.arrayBuffer(), updated = Number(url.searchParams.get("updated"));
    if (data.byteLength > MAX_BYTES) return json({ error: "Too large." }, 413);
    if (data.byteLength < 40 || !Number.isFinite(updated)) return json({ error: "Bad request." }, 400);
    const held = await blobs.list(`${room}/`);
    if (held.length >= MAX_ENTRIES && !held.some((b) => b.key === key)) return json({ error: "Vault full." }, 507);
    await blobs.set(key, data, updated);
    return json({ ok: true });
  }
  return json({ error: "Not allowed." }, 405);
}
