/** Unbiased secure randomness. The engine takes it as a parameter so tests can fix the outcomes. */
export type RandomInt = (maxExclusive: number) => number;

export const secureInt: RandomInt = (max) => {
  if (!Number.isInteger(max) || max < 1 || max > 0x1_0000_0000) throw new RangeError('bad range');
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % max;
};

export function shuffle<T>(items: T[], rand: RandomInt): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
