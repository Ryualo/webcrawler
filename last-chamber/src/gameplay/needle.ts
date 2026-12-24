import type { GameView } from '../../shared/protocol';
import type { Seat } from '../../shared/rules';
import { smooth } from './atmosphere';

const toward = (s: Seat) => (s === 0 ? 0 : Math.PI);
const easeOut = (x: number) => 1 - (1 - Math.max(0, Math.min(1, x))) ** 3;

/** Angle of the Vessel's needle. 0 points at seat 0, pi at seat 1. The same for both players. */
export function needleAngle(g: GameView | undefined, now: number): number {
  if (!g || g.phase === 'lobby') return Math.PI / 2;
  const dt = now - g.phaseAt;
  switch (g.phase) {
    case 'entering':
    case 'rules':
      return Math.PI / 2;
    case 'selection':
      return toward(g.turn) - (1 - easeOut(dt / 3_900)) * Math.PI * 9;
    case 'resolving': {
      const p = g.pending!;
      const len = (g.deadline ?? g.phaseAt + 4_000) - g.phaseAt;
      const travel = p.action === 'face' ? Math.PI * 2 : Math.PI * 3;
      const tremble = Math.sin(now / 21) * 0.025 * smooth((dt - len * 0.6) / 600);
      return toward(p.actor) + travel * smooth(dt / (len * 0.68)) + tremble;
    }
    case 'outcome':
    case 'over':
      return toward(g.outcome?.target ?? g.turn);
    default: {
      const from = g.outcome && g.turnNo > 0 ? toward(g.outcome.target) : toward(g.turn);
      return from + (toward(g.turn) - from) * smooth(dt / 900);
    }
  }
}
