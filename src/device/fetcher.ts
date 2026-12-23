/**
 * Worker that downloads a model file into the extension's private storage.
 * It continues where an earlier attempt stopped and checks the finished file.
 */
import { Sha256 } from './sha256';
import type { DeviceModel } from './models';

const AUTH = 'https://auth.docker.io/token?service=registry.docker.io&scope=repository:';
const REGISTRY = 'https://registry-1.docker.io/v2/';
const post = (m: any) => (self as any).postMessage(m);

class Stop extends Error {}

async function openPart(m: DeviceModel) {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('models', { create: true });
  const file: any = await dir.getFileHandle(`${m.id}.part`, { create: true });
  return { dir, file, out: await file.createSyncAccessHandle() };
}

async function download(m: DeviceModel) {
  const { file, out } = await openPart(m);
  try {
    let have: number = out.getSize();
    if (have > m.bytes) out.truncate((have = 0));
    let told = 0;
    const tell = () => { const now = Date.now(); if (now - told > 400) { told = now; post({ phase: 'downloading', have }); } };
    for (let failures = 0; have < m.bytes; ) {
      const before = have;
      try {
        const auth = await fetch(`${AUTH}${m.repo}:pull`, { credentials: 'omit' });
        if (!auth.ok) throw new Error(`The model library answered ${auth.status}.`);
        const { token } = await auth.json();
        const res = await fetch(`${REGISTRY}${m.repo}/blobs/sha256:${m.sha256}`, { credentials: 'omit', headers: { authorization: `Bearer ${token}`, ...(have ? { range: `bytes=${have}-` } : {}) } });
        if (res.status === 404 || res.status === 401) throw new Stop('This model is no longer offered by the library.');
        if (!res.ok || !res.body) throw new Error(`The model library answered ${res.status}.`);
        if (have && res.status !== 206) out.truncate((have = 0));
        const r = res.body.getReader();
        for (;;) {
          const { done, value } = await r.read();
          if (done) break;
          if (have + value.length > m.bytes) throw new Stop('The download is larger than expected, so it was stopped.');
          if (out.write(value, { at: have }) !== value.length) throw new DOMException('full', 'QuotaExceededError');
          have += value.length;
          tell();
        }
      } catch (e: any) {
        out.flush();
        if (e instanceof Stop) throw e;
        if (e?.name === 'QuotaExceededError') throw new Error('There is not enough free disk space for this model.');
        failures = have > before ? 1 : failures + 1;
        if (failures > 4) throw new Error(`The download stopped: ${e?.message || e} Start it again to continue from here.`);
        await new Promise((ok) => setTimeout(ok, 1000 * 2 ** failures));
      }
    }
    out.flush();
    post({ phase: 'checking', have });
    const hash = new Sha256(), chunk = new Uint8Array(4 << 20);
    for (let at = 0; at < have; ) at += (hash.update(chunk.subarray(0, out.read(chunk, { at }))), Math.min(chunk.length, have - at));
    if (hash.hex() !== m.sha256) {
      out.truncate(0);
      throw new Error('The downloaded file did not match its published fingerprint and was thrown away. Try again.');
    }
  } finally {
    out.close();
  }
  await file.move(`${m.id}.gguf`);
  post({ phase: 'ready', have: m.bytes });
}

self.onmessage = (e: MessageEvent<DeviceModel>) => {
  download(e.data).catch((x) => post({ error: String(x?.message || x) }));
};
