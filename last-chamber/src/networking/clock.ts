/** Estimates server time from ping round trips, trusting the fastest recent sample. */
let samples: { rtt: number; offset: number }[] = [];
let offset = 0;

export function addSample(sentAt: number, serverTime: number, receivedAt = performance.now()) {
  const rtt = receivedAt - sentAt;
  samples = [...samples, { rtt, offset: serverTime + rtt / 2 - receivedAt }].slice(-12);
  const best = samples.reduce((a, b) => (b.rtt < a.rtt ? b : a)).offset;
  // Small corrections are eased in so animations never jump.
  offset = Math.abs(best - offset) > 250 ? best : offset + (best - offset) * 0.4;
}
export function seedClock(serverNow: number) {
  samples = [];
  offset = serverNow - performance.now();
}
export const latency = () => (samples.length ? Math.min(...samples.slice(-4).map((s) => s.rtt)) : null);
export const serverNow = () => (offset ? performance.now() + offset : Date.now());
