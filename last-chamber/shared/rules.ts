/**
 * The rules of the table. Pure data and pure functions, shared by the server (which enforces
 * them) and the client (which only displays them).
 *
 * The Vessel holds a number of sealed omens. How many are marked is public; which ones is not.
 *  - FACE IT: open the next seal on yourself. Survive and you gain nerve.
 *  - TURN IT: open the next seal on your opponent. It takes one candle plus all the nerve you
 *    are holding, but never the last one along with others. If the seal is hollow, the nerve is wasted.
 *  - LISTEN: once a round, learn the seal *after* the next one: the one your opponent will
 *    have to decide about. Tell them the truth, or do not.
 */
export type Seat = 0 | 1;
export type Action = 'face' | 'turn';
export type Omen = 'hollow' | 'marked';
export type Stage = 'early' | 'middle' | 'late' | 'final';
export type Phase =
  | 'lobby'
  | 'entering'
  | 'rules'
  | 'selection'
  | 'round'
  | 'turn'
  | 'resolving'
  | 'outcome'
  | 'finale'
  | 'over';

export const STAGES: Stage[] = ['early', 'middle', 'late', 'final'];
export const START_CANDLES = 4;
export const MAX_NERVE = 2;
export const TURN_MS = 45_000;

/** Milliseconds each scripted phase lasts. Resolving varies; see `suspenseMs`. */
export const PHASE_MS = {
  entering: 7_000,
  rules: 24_000,
  selection: 5_200,
  round: 5_000,
  outcome: 5_200,
  finale: 9_000,
} as const;

export function roundComposition(round: number): { seals: number; marked: number } {
  return (
    [
      { seals: 6, marked: 2 },
      { seals: 6, marked: 3 },
      { seals: 7, marked: 3 },
      { seals: 7, marked: 4 },
    ][round - 1] ?? { seals: 6, marked: 4 }
  );
}

export function stageFor(round: number, candles: readonly [number, number]): Stage {
  const lost = START_CANDLES * 2 - candles[0] - candles[1];
  if (Math.min(...candles) <= 1) return 'final';
  if (lost >= 4 || round >= 4) return 'late';
  if (lost >= 2 || round >= 2) return 'middle';
  return 'early';
}

export const other = (s: Seat): Seat => (s === 0 ? 1 : 0);

/** Candles taken if the omen is marked. */
export const damageOf = (action: Action, nerve: number) => (action === 'turn' ? 1 + nerve : 1);

/** The last candle only ever goes out alone, so nobody loses without having sat in the final dark. */
export const candlesLost = (power: number, candles: number) => (candles > 1 ? Math.min(power, candles - 1) : candles);
