// Fixed-topology recurrent network whose weights evolve.
//
//   42 inputs -> 24 tanh -> 16 tanh -> 12 outputs, plus direct input->output "reflex" links.
//   Outputs 8-11 are fed back as inputs 38-41 on the next thought (evolved working memory).
//
// The original project's 12 -> 24 -> 16 -> 2 brain is embedded exactly: its 12 inputs are inputs 0-11
// and its two outputs are outputs 0-1, so genomes from generation_history.json keep their behaviour.
import { tanh } from "./math.ts";

export const BRAIN_VERSION = 2;
export const N_IN = 42, N_H1 = 24, N_H2 = 16, N_OUT = 12, N_CTX = 4;
export const N_MOTOR = 3; // thrust, turn, bite: the outputs that lifetime learning can adjust

export const INPUTS = [
  "eye 1 distance", "eye 1 kind", "eye 2 distance", "eye 2 kind", "eye 3 distance", "eye 3 kind",
  "eye 4 distance", "eye 4 kind", "eye 5 distance", "eye 5 kind", "speed", "turning",
  "constant", "energy", "pain",
  "food ahead", "food side", "other kind ahead", "other kind side", "own kind ahead", "own kind side",
  "kinship", "crowding",
  "ground here", "ground ahead", "ground side", "hazard",
  "call A ahead", "call A side", "call B ahead", "call B side",
  "food memory ahead", "food memory side", "danger memory ahead", "danger memory side", "recognition",
  "daylight", "climate stress", "context 1", "context 2", "context 3", "context 4",
] as const;
export const OUTPUTS = [
  "thrust", "turn", "bite", "call A", "call B", "share", "breed", "rest",
  "context 1", "context 2", "context 3", "context 4",
] as const;

const h1 = 0, h2 = h1 + N_IN * N_H1, out = h2 + N_H1 * N_H2, skip = out + N_H2 * N_OUT;
export const WEIGHT_COUNT = skip + N_IN * N_OUT;
/** Offsets into the flat weight array. Each block is stored row by row: one row = one neuron's incoming weights. */
export const LAYOUT = {
  h1, h2, out, skip,
  blocks: [[h1, N_H1, N_IN], [h2, N_H2, N_H1], [out, N_OUT, N_H2], [skip, N_OUT, N_IN]] as [number, number, number][],
};

/** Learned adjustments: for each motor output, one per hidden-2 neuron and one per input. */
export const PLASTIC_COUNT = N_MOTOR * (N_H2 + N_IN);

/**
 * One thought. `w`/`wo`: genome weights and the organism's offset. `learned`/`lo`: lifetime adjustments, or null.
 * `H1`, `H2`, `y` receive activations. `noise` is exploration added to the motor outputs before squashing.
 */
export function think(
  w: Float32Array, wo: number, x: Float32Array,
  H1: Float32Array, H2: Float32Array, y: Float32Array,
  learned: Float32Array | null, lo: number,
  noise: Float32Array | null = null, no = 0,
): void {
  let p = wo;
  for (let j = 0; j < N_H1; j++) {
    let s = 0;
    for (let i = 0; i < N_IN; i += 3) s += w[p + i] * x[i] + w[p + i + 1] * x[i + 1] + w[p + i + 2] * x[i + 2];
    H1[j] = tanh(s);
    p += N_IN;
  }
  for (let j = 0; j < N_H2; j++) {
    let s = 0;
    for (let i = 0; i < N_H1; i += 4) s += w[p + i] * H1[i] + w[p + i + 1] * H1[i + 1] + w[p + i + 2] * H1[i + 2] + w[p + i + 3] * H1[i + 3];
    H2[j] = tanh(s);
    p += N_H1;
  }
  let q = wo + skip;
  for (let j = 0; j < N_OUT; j++) {
    let s = 0;
    for (let i = 0; i < N_H2; i += 4) s += w[p + i] * H2[i] + w[p + i + 1] * H2[i + 1] + w[p + i + 2] * H2[i + 2] + w[p + i + 3] * H2[i + 3];
    for (let i = 0; i < N_IN; i += 3) s += w[q + i] * x[i] + w[q + i + 1] * x[i + 1] + w[q + i + 2] * x[i + 2];
    if (learned && j < N_MOTOR) {
      const a = lo + j * (N_H2 + N_IN), b = a + N_H2;
      for (let i = 0; i < N_H2; i++) s += learned[a + i] * H2[i];
      for (let i = 0; i < N_IN; i++) s += learned[b + i] * x[i];
    }
    if (noise && j < N_MOTOR) s += noise[no + j];
    y[j] = tanh(s);
    p += N_H2;
    q += N_IN;
  }
}

/** Places an original 12x24, 24x16, 16x2 brain (rows = inputs) into the new layout. All new links are zero. */
export function embedLegacyBrain(w1: number[][], w2: number[][], w3: number[][]): Float32Array {
  const shape = (m: number[][], r: number, c: number) =>
    Array.isArray(m) && m.length === r && m.every((row) => row.length === c && row.every(Number.isFinite));
  if (!shape(w1, 12, 24) || !shape(w2, 24, 16) || !shape(w3, 16, 2)) throw new Error("Not an original 12-24-16-2 brain");
  const w = new Float32Array(WEIGHT_COUNT);
  for (let j = 0; j < 24; j++) for (let i = 0; i < 12; i++) w[h1 + j * N_IN + i] = w1[i][j];
  for (let j = 0; j < 16; j++) for (let i = 0; i < 24; i++) w[h2 + j * N_H1 + i] = w2[i][j];
  for (let j = 0; j < 2; j++) for (let i = 0; i < 16; i++) w[out + j * N_H2 + i] = w3[i][j];
  // The original always moved and bred without asking its brain; these constants keep imports viable.
  w[skip + 6 * N_IN + 12] = 1; // breed when able
  w[skip + 2 * N_IN + 12] = 0.8; // bite on contact
  return w;
}
