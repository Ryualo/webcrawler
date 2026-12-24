/** G.711 mu-law: one byte per sample, and every browser can do it without a codec API. */
const MU = 255;
const LOG = Math.log(1 + MU);

export function encodeMuLaw(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const x = Math.max(-1, Math.min(1, samples[i]));
    out[i] = Math.round(((Math.sign(x) * Math.log(1 + MU * Math.abs(x))) / LOG) * 127.5 + 127.5);
  }
  return out;
}

const TABLE = Float32Array.from({ length: 256 }, (_, b) => {
  const y = (b - 127.5) / 127.5;
  return (Math.sign(y) * ((1 + MU) ** Math.abs(y) - 1)) / MU;
});

export function decodeMuLaw(bytes: Uint8Array): Float32Array {
  const out = new Float32Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = TABLE[bytes[i]];
  return out;
}
