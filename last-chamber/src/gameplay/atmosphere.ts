import type { RoomView } from '../../shared/protocol';
import type { Stage } from '../../shared/rules';
import { PHASE_MS, STAGES } from '../../shared/rules';
import { type EnvState, distortion, lampLevel } from '../../shared/timeline';

/**
 * One reading of the room's mood, derived only from server state and server time. The renderer
 * and the audio director both use it, which is what keeps light and sound together, and both
 * players in the same room.
 */
export const atmos = {
  now: 0,
  /** Lamp brightness. */
  lamp: 1,
  /** Lamp swing, radians. */
  sway: 0,
  /** Multiplier on candlelight. */
  candle: 1,
  /** Multiplier on background sound: drops before something is decided. */
  hush: 1,
  /** 0..1 while a committed action hangs in the air. */
  suspense: 0,
  distortion: 0,
  stage: 'early' as Stage,
  /** Stage as 0..1, eased. */
  dread: 0,
};

const MENU_ENV: EnvState = { seed: 90210, startedAt: 0, stages: [{ stage: 'middle', at: 0 }], anomalies: [] };
const clamp = (x: number) => Math.max(0, Math.min(1, x));
export const smooth = (x: number) => {
  const c = clamp(x);
  return c * c * (3 - 2 * c);
};
/** A tube catching: a few false starts, then on. */
const strike = (ms: number) => (ms < 0 ? 0 : ms < 90 ? 0.6 : ms < 260 ? 0.04 : ms < 330 ? 0.8 : ms < 520 ? 0.15 : ms < 600 ? 1.1 : 0.85 + 0.15 * smooth((ms - 600) / 600));

export function updateAtmosphere(now: number, room: RoomView | null) {
  const g = room?.game;
  const env = g?.env ?? MENU_ENV;
  const inMatch = !!g && g.phase !== 'lobby';
  const dt = g ? now - g.phaseAt : 0;
  let lamp = inMatch ? lampLevel(env, now) : lampLevel(MENU_ENV, now) * (g ? 1 : 0.85);
  let candle = 1;
  let hush = 1;
  let suspense = 0;
  let sway = 0;

  if (g && inMatch) {
    switch (g.phase) {
      case 'entering':
        lamp *= strike(dt - 2_600);
        hush = 0.35 + 0.65 * smooth((dt - 2_600) / 3_000);
        break;
      case 'selection':
        lamp *= 1 - 0.6 * smooth(dt / 500) * (1 - smooth((dt - 3_900) / 700));
        hush = 0.5;
        break;
      case 'resolving': {
        const len = (g.deadline ?? g.phaseAt + 4_000) - g.phaseAt;
        suspense = smooth(dt / (len * 0.8));
        lamp *= 1 - 0.5 * suspense;
        hush = 1 - 0.85 * smooth(dt / 900);
        break;
      }
      case 'outcome':
        if (g.outcome?.omen === 'marked') {
          lamp *= strike(dt - 520);
          sway = 0.05 * Math.exp(-dt / 2_600) * Math.sin(dt / 310);
        } else lamp *= 0.5 + 0.5 * smooth(dt / 900) + 0.12 * Math.exp(-(((dt - 260) / 160) ** 2));
        hush = 0.15 + 0.85 * smooth((dt - 1_200) / 2_800);
        break;
      case 'finale': {
        const dark = PHASE_MS.finale - 2_400;
        lamp *= dt < 900 ? (Math.floor(dt / 70) % 3 ? 0.25 : 0.9) : strike(dt - dark);
        candle = 1 + 0.8 * smooth((dt - 900) / 1_500) * (1 - smooth((dt - dark) / 1_200));
        hush = dt < dark ? 0.04 : 0.5;
        break;
      }
      case 'over':
        lamp *= strike(dt - 3_400) * 0.8;
        hush = 0.1 + 0.6 * smooth((dt - 3_400) / 4_000);
        break;
    }
  }
  const stage = g?.stage ?? 'early';
  const target = inMatch ? STAGES.indexOf(stage) / 3 : 0.2;
  atmos.dread += (target - atmos.dread) * 0.02;
  if (inMatch && (stage === 'late' || stage === 'final')) sway += 0.012 * Math.sin(now / 1_900);
  if (stage === 'final' && inMatch) hush *= 0.6;
  atmos.now = now;
  atmos.lamp = lamp;
  atmos.sway = sway;
  atmos.candle = candle;
  atmos.hush = hush;
  atmos.suspense = suspense;
  atmos.stage = stage;
  atmos.distortion = inMatch ? distortion(env, now) : 0;
}
