/**
 * The authoritative game. Pure state transitions: no sockets, no storage, no clocks of its own.
 * `now` and `rand` are always passed in.
 */
import type { GameView, OutcomeView, WhisperView } from '../../shared/protocol';
import {
  type Action,
  type Omen,
  type Phase,
  type Seat,
  MAX_NERVE,
  PHASE_MS,
  STAGES,
  START_CANDLES,
  TURN_MS,
  candlesLost,
  damageOf,
  other,
  roundComposition,
  stageFor,
} from '../../shared/rules';
import type { AnomalyId, EnvState } from '../../shared/timeline';
import { type RandomInt, shuffle } from './random';

export interface Fighter {
  candles: number;
  nerve: number;
  whispers: number;
}

export interface Engine {
  /** Multiplies every phase length. 1 in production; tests run faster. */
  pace: number;
  phase: Phase;
  phaseAt: number;
  deadline: number | null;
  match: number;
  round: number;
  turnNo: number;
  turn: Seat;
  /** Secret. Only `view` decides what leaves the server, and this never does. */
  seals: Omen[];
  drawn: number;
  fighters: [Fighter, Fighter];
  pending: { actor: Seat; action: Action; target: Seat; power: number; timedOut: boolean } | null;
  outcome: OutcomeView | null;
  env: EnvState | null;
  anomalyDeck: AnomalyId[];
  winner: Seat | null;
  endReason: 'candles' | 'forfeit' | null;
  startedAt: number;
  score: [number, number];
  skips: [boolean, boolean];
  log: OutcomeView[];
  whispers: [WhisperView | null, WhisperView | null];
}

export type Rejection = 'not_your_turn' | 'stale_turn' | 'not_allowed';
export type Result = { ok: true } | { ok: false; reason: Rejection };
const OK: Result = { ok: true };
const no = (reason: Rejection): Result => ({ ok: false, reason });

const fresh = (): Fighter => ({ candles: START_CANDLES, nerve: 0, whispers: 1 });

export function createEngine(now: number, pace = 1): Engine {
  return {
    pace,
    phase: 'lobby', phaseAt: now, deadline: null, match: 0, round: 0, turnNo: 0, turn: 0, seals: [], drawn: 0,
    fighters: [fresh(), fresh()], pending: null, outcome: null, env: null, anomalyDeck: [], winner: null, endReason: null,
    startedAt: 0, score: [0, 0], skips: [false, false], log: [], whispers: [null, null],
  };
}

export const inMatch = (g: Engine) => g.phase !== 'lobby' && g.phase !== 'over';

function enter(g: Engine, phase: Phase, now: number, ms: number | null) {
  g.phase = phase;
  g.phaseAt = now;
  g.deadline = ms === null ? null : now + Math.round(ms * g.pace);
}

export function startMatch(g: Engine, now: number, rand: RandomInt) {
  g.match++;
  g.round = 0;
  g.turnNo = 0;
  g.fighters = [fresh(), fresh()];
  g.pending = g.outcome = g.winner = g.endReason = null;
  g.log = [];
  g.skips = [false, false];
  g.whispers = [null, null];
  g.seals = [];
  g.drawn = 0;
  g.startedAt = now;
  g.env = { seed: rand(0x7fffffff), startedAt: now, stages: [{ stage: 'early', at: now }], anomalies: [] };
  g.anomalyDeck = shuffle<AnomalyId>(['clockReverse', 'photo', 'chair', 'door', 'footprints', 'crate', 'stains'], rand);
  // A rematch skips the walk-in and the rules.
  if (g.match === 1) enter(g, 'entering', now, PHASE_MS.entering);
  else select(g, now, rand);
}

function select(g: Engine, now: number, rand: RandomInt) {
  g.turn = rand(2) as Seat;
  enter(g, 'selection', now, PHASE_MS.selection);
}

function startRound(g: Engine, now: number, rand: RandomInt) {
  g.round++;
  const { seals, marked } = roundComposition(g.round);
  g.seals = shuffle<Omen>(Array.from({ length: seals }, (_, i) => (i < marked ? 'marked' : 'hollow')), rand);
  g.drawn = 0;
  g.whispers = [null, null];
  for (const f of g.fighters) f.whispers = 1;
  updateEnv(g, now, rand);
  enter(g, 'round', now, PHASE_MS.round);
}

function startTurn(g: Engine, now: number) {
  g.turnNo++;
  g.pending = null;
  enter(g, 'turn', now, TURN_MS);
}

export const suspenseMs = (g: Engine, rand: RandomInt) => 3_200 + rand(1_400) + (g.env?.stages.at(-1)?.stage === 'final' ? 1_600 : 0);

export function act(g: Engine, seat: Seat, action: Action, turnNo: number, now: number, rand: RandomInt, timedOut = false): Result {
  if (turnNo !== g.turnNo) return no('stale_turn');
  if (g.phase !== 'turn') return no('not_allowed');
  if (seat !== g.turn) return no('not_your_turn');
  g.pending = { actor: seat, action, target: action === 'face' ? seat : other(seat), power: damageOf(action, g.fighters[seat].nerve), timedOut };
  enter(g, 'resolving', now, suspenseMs(g, rand));
  return OK;
}

/** Learn the seal after the next one. Free, once per round, on your own turn. */
export function listen(g: Engine, seat: Seat, turnNo: number): Result {
  if (turnNo !== g.turnNo) return no('stale_turn');
  if (g.phase !== 'turn' || g.fighters[seat].whispers < 1 || g.drawn + 1 >= g.seals.length) return no('not_allowed');
  if (seat !== g.turn) return no('not_your_turn');
  g.fighters[seat].whispers--;
  g.whispers[seat] = { match: g.match, round: g.round, seal: g.drawn + 1, omen: g.seals[g.drawn + 1] };
  return OK;
}

function resolve(g: Engine, now: number) {
  const p = g.pending!;
  const omen = g.seals[g.drawn++];
  const actor = g.fighters[p.actor];
  const target = g.fighters[p.target];
  const o: OutcomeView = { turnNo: g.turnNo, actor: p.actor, action: p.action, target: p.target, omen, lost: 0, nerveGained: 0, nerveSpent: 0, timedOut: p.timedOut };
  if (p.action === 'turn') {
    o.nerveSpent = actor.nerve;
    actor.nerve = 0;
  }
  if (omen === 'marked') {
    o.lost = candlesLost(p.power, target.candles);
    target.candles -= o.lost;
  } else if (p.action === 'face' && actor.nerve < MAX_NERVE) {
    actor.nerve++;
    o.nerveGained = 1;
  }
  g.pending = null;
  g.outcome = o;
  g.log.push(o);
  enter(g, 'outcome', now, PHASE_MS.outcome);
}

/** Move the room's stage forward (never back) and schedule what changes in the dark. */
function updateEnv(g: Engine, now: number, rand: RandomInt): boolean {
  const env = g.env!;
  const current = env.stages.at(-1)!.stage;
  const next = stageFor(g.round, [g.fighters[0].candles, g.fighters[1].candles]);
  let changed = false;
  if (STAGES.indexOf(next) > STAGES.indexOf(current)) {
    env.stages.push({ stage: next, at: now });
    changed = true;
  }
  const lost = START_CANDLES * 2 - g.fighters[0].candles - g.fighters[1].candles;
  if (lost > 0 && !env.anomalies.some((a) => a.id === 'tally')) env.anomalies.push({ id: 'tally', at: now + 1_200 });
  const quota = [0, 2, 5, 6][STAGES.indexOf(env.stages.at(-1)!.stage)];
  const have = env.anomalies.filter((a) => a.id !== 'tally').length;
  // At most one new wrongness at a time, or nobody would notice any of them.
  if (have < quota && g.anomalyDeck.length) {
    const last = env.anomalies.at(-1)?.at ?? 0;
    env.anomalies.push({ id: g.anomalyDeck.shift()!, at: Math.max(now + 1_500 + rand(2_000), last + 2_500) });
  }
  return changed;
}

function finish(g: Engine, winner: Seat, reason: 'candles' | 'forfeit', now: number) {
  g.winner = winner;
  g.endReason = reason;
  g.score[winner]++;
  g.pending = null;
  enter(g, 'over', now, null);
}

/** Run whatever is due. Returns true if anything changed. */
export function advance(g: Engine, now: number, rand: RandomInt): boolean {
  if (g.deadline === null || now < g.deadline) return false;
  switch (g.phase) {
    case 'entering':
      enter(g, 'rules', now, PHASE_MS.rules);
      break;
    case 'rules':
      select(g, now, rand);
      break;
    case 'selection':
      startRound(g, now, rand);
      break;
    case 'round':
    case 'finale':
      startTurn(g, now);
      break;
    case 'turn':
      // Hesitate too long and the Vessel turns to you.
      act(g, g.turn, 'face', g.turnNo, now, rand, true);
      break;
    case 'resolving':
      resolve(g, now);
      break;
    case 'outcome': {
      const dead = g.fighters.findIndex((f) => f.candles <= 0);
      if (dead >= 0) {
        finish(g, other(dead as Seat), 'candles', now);
        break;
      }
      g.turn = other(g.turn);
      const wasFinal = g.env!.stages.at(-1)!.stage === 'final';
      const roundDone = !g.seals.slice(g.drawn).includes('marked');
      const changed = updateEnv(g, now, rand);
      if (!wasFinal && changed && g.env!.stages.at(-1)!.stage === 'final') {
        // Reload inside the finale so the last stretch always opens on a full Vessel.
        startRound(g, now, rand);
        enter(g, 'finale', now, PHASE_MS.finale);
      } else if (roundDone) startRound(g, now, rand);
      else startTurn(g, now);
      break;
    }
    default:
      g.deadline = null;
  }
  return true;
}

export function skipRules(g: Engine, seat: Seat, now: number): boolean {
  if (g.phase !== 'rules' || g.skips[seat]) return false;
  g.skips[seat] = true;
  if (g.skips[0] && g.skips[1]) g.deadline = now;
  return true;
}

export function forfeit(g: Engine, loser: Seat, now: number) {
  if (inMatch(g)) finish(g, other(loser), 'forfeit', now);
}

/** Shift every timer by the length of a pause so nobody loses time to a dropped connection. */
export function shift(g: Engine, ms: number) {
  g.phaseAt += ms;
  if (g.deadline !== null) g.deadline += ms;
}

export function view(g: Engine): GameView {
  const left = g.seals.slice(g.drawn);
  return {
    phase: g.phase, phaseAt: g.phaseAt, deadline: g.deadline, match: g.match, round: g.round, turnNo: g.turnNo, turn: g.turn,
    sealsTotal: g.seals.length, sealsLeft: left.length, markedLeft: left.filter((s) => s === 'marked').length,
    opened: g.seals.slice(0, g.drawn),
    pending: g.pending && { actor: g.pending.actor, action: g.pending.action, target: g.pending.target, power: g.pending.power },
    outcome: g.outcome, stage: g.env?.stages.at(-1)?.stage ?? 'early', env: g.env, winner: g.winner, endReason: g.endReason,
    score: g.score, skips: g.skips, log: g.log,
  };
}
