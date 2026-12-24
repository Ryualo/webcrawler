// Optional cloud copy of saves. There is no sign-up: a random key made in this browser is the account.
// Saves are encrypted here with a key derived from it, so the server stores bytes it cannot read.
const API = "/api/vault";
const enc = new TextEncoder(), dec = new TextDecoder();
const ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789"; // no look-alikes
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

/** 25 letters, about 122 bits: beyond guessing. */
export function makeKey(): string {
  let s = "";
  while (s.length < 25) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 240 && s.length < 25) s += ALPHABET[b % 30];
  return s.match(/.{5}/g)!.join("-");
}
export const normalKey = (k: string) => k.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const validKey = (k: string) => { const n = normalKey(k); return n.length === 25 && [...n].every((c) => ALPHABET.includes(c)); };

export interface VaultEntry { id: string; updated: number; size: number }
export class Vault {
  private constructor(private_: { room: string; secret: CryptoKey; base: string }) { this.room = private_.room; this.secret = private_.secret; this.base = private_.base; }
  private room: string; private secret: CryptoKey; private base: string;

  static async open(key: string, base = API): Promise<Vault> {
    if (!validKey(key)) throw new Error("A vault key has 25 letters and digits.");
    const raw = await crypto.subtle.importKey("raw", enc.encode(normalKey(key)), "HKDF", false, ["deriveKey", "deriveBits"]);
    const how = (info: string) => ({ name: "HKDF", hash: "SHA-256", salt: enc.encode("emulution vault 1"), info: enc.encode(info) });
    const room = hex(await crypto.subtle.deriveBits(how("room"), raw, 256)); // what the server sees; the key cannot be recovered from it
    const secret = await crypto.subtle.deriveKey(how("content"), raw, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    return new Vault({ room, secret, base });
  }
  static async available(base = API): Promise<boolean> {
    try { const r = await fetch(base, { signal: AbortSignal.timeout(6000) }); return r.ok && ((await r.json()) as { vault?: number }).vault === 1; } catch { return false; }
  }
  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    const r = await fetch(`${this.base}/${path}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${this.room}` } });
    if (!r.ok) throw new Error(r.status === 404 ? "Not found in the vault." : r.status === 413 ? "This world is too large for the vault." : r.status === 507 ? "The vault is full. Delete a world from it first." : `The vault answered with an error (${r.status}).`);
    return r;
  }
  async list(): Promise<VaultEntry[]> { return ((await (await this.call("")).json()) as { entries: VaultEntry[] }).entries; }
  /** `meta` travels inside the encrypted part. */
  async put(id: string, meta: unknown, bytes: Uint8Array, updated: number): Promise<void> {
    const m = enc.encode(JSON.stringify(meta)), plain = new Uint8Array(4 + m.length + bytes.length);
    new DataView(plain.buffer).setUint32(0, m.length);
    plain.set(m, 4); plain.set(bytes, 4 + m.length);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(id) }, this.secret, plain));
    const body = new Uint8Array(12 + sealed.length);
    body.set(iv); body.set(sealed, 12);
    await this.call(`${id}?updated=${updated}`, { method: "PUT", body });
  }
  async get<M>(id: string): Promise<{ meta: M; bytes: Uint8Array }> {
    const body = new Uint8Array(await (await this.call(id)).arrayBuffer());
    let plain: Uint8Array;
    try { plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: body.subarray(0, 12), additionalData: enc.encode(id) }, this.secret, body.subarray(12))); }
    catch { throw new Error("This vault copy is damaged and was not opened."); }
    const n = new DataView(plain.buffer).getUint32(0);
    return { meta: JSON.parse(dec.decode(plain.subarray(4, 4 + n))) as M, bytes: plain.slice(4 + n) };
  }
  async delete(id: string): Promise<void> { await this.call(id, { method: "DELETE" }); }
}
