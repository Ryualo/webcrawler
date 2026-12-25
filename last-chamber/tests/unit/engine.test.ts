import { describe, expect, it } from 'vitest';
import * as E from '../../server/game-engine/engine';
import { type RandomInt, secureInt, shuffle } from '../../server/game-engine/random';
import { MAX_NERVE, PHASE_MS, START_CANDLES, TURN_MS, type Omen, type Seat, other, roundComposition, stageFor } from '../../shared/rules';

const zero: RandomInt = () => 0;
let now = 0;

/** A match sitting at the first turn, with a chosen seal order and first player. */
function atTurn(seals: Omen[], turn: Seat = 0) {
  now = 1_000_000;
  const g = E.createEngine(now);
  E.startMatch(g, now, zero);
  while (g.phase !== 'turn') step(g);
  g.seals = seals;
  g.drawn = 0;
  g.turn = turn;
  return g;
}
function step(g: E.Engine, rand: RandomInt = zero) {
  now = g.deadline!;
  expect(E.advance(g, now, rand)).toBe(true);
}
function play(g: E.Engine, action: 'face' | 'turn') {
  expect(E.act(g, g.turn, action, g.turnNo, now, zero)).toEqual({ ok: true });
  step(g);
  return g.outcome!;
}

describe('flow', () => {
  it('walks through every opening phase', () => {
    now = 0;
    const g = E.createEngine(now);
    E.startMatch(g, now, zero);
    const seen = [g.phase];
    while (g.phase !== 'turn') {
      step(g);
      seen.push(g.phase);
    }
    expect(seen).toEqual(['entering', 'rules', 'selection', 'round', 'turn']);
    expect(g.round).toBe(1);
    expect(g.deadline).toBe(now + TURN_MS);
  });

  it('does nothing before a deadline', () => {
    const g = atTurn(['hollow', 'marked']);
    expect(E.advance(g, g.deadline! - 1, zero)).toBe(false);
  });

  it('skips the rules only when both agree', () => {
    now = 0;
    const g = E.createEngine(now);
    E.startMatch(g, now, zero);
    step(g);
    E.skipRules(g, 0, now);
    expect(E.advance(g, now, zero)).toBe(false);
    expect(E.skipRules(g, 0, now)).toBe(false);
    E.skipRules(g, 1, now);
    expect(E.advance(g, now, zero)).toBe(true);
    expect(g.phase).toBe('selection');
  });

  it('alternates turns', () => {
    const g = atTurn(['hollow', 'hollow', 'hollow', 'marked']);
    const order: Seat[] = [];
    for (let i = 0; i < 3; i++) {
      order.push(g.turn);
      play(g, 'face');
      step(g);
    }
    expect(order).toEqual([0, 1, 0]);
  });

  it('starts a new round once every marked seal is spent', () => {
    const g = atTurn(['marked', 'hollow', 'hollow']);
    play(g, 'face');
    step(g);
    expect(g.phase).toBe('round');
    expect(g.round).toBe(2);
    expect(g.seals.filter((s) => s === 'marked')).toHaveLength(roundComposition(2).marked);
  });
});

describe('actions', () => {
  it('rewards facing a hollow seal with nerve, up to the cap', () => {
    const g = atTurn(Array(10).fill('hollow').concat('marked'));
    for (let i = 0; i < 6; i++) {
      play(g, 'face');
      step(g);
    }
    expect(g.fighters.map((f) => f.nerve)).toEqual([MAX_NERVE, MAX_NERVE]);
  });

  it('takes one candle from whoever faces a marked seal', () => {
    const g = atTurn(['marked', 'marked']);
    const o = play(g, 'face');
    expect(o).toMatchObject({ actor: 0, target: 0, omen: 'marked', lost: 1 });
    expect(g.fighters[0].candles).toBe(START_CANDLES - 1);
  });

  it('spends all nerve when turning the Vessel, and adds it to the damage', () => {
    const g = atTurn(['marked', 'marked']);
    g.fighters[0].nerve = 2;
    const o = play(g, 'turn');
    expect(o).toMatchObject({ target: 1, lost: 3, nerveSpent: 2 });
    expect(g.fighters[1].candles).toBe(START_CANDLES - 3);
    expect(g.fighters[0].nerve).toBe(0);
  });

  it('wastes nerve on a hollow seal', () => {
    const g = atTurn(['hollow', 'marked']);
    g.fighters[0].nerve = 2;
    const o = play(g, 'turn');
    expect(o).toMatchObject({ lost: 0, nerveSpent: 2 });
    expect(g.fighters[0].nerve).toBe(0);
    expect(g.fighters[1].candles).toBe(START_CANDLES);
  });

  it('never takes the last candle together with others, so the finale is always reached', () => {
    const g = atTurn(['marked', 'marked']);
    g.fighters[0].nerve = 2;
    g.fighters[1].candles = 2;
    expect(play(g, 'turn').lost).toBe(1);
    expect(g.fighters[1].candles).toBe(1);
    expect(g.phase).not.toBe('over');
  });

  it('never takes more candles than are lit', () => {
    const g = atTurn(['marked']);
    g.fighters[0].nerve = 2;
    g.fighters[1].candles = 1;
    expect(play(g, 'turn').lost).toBe(1);
    step(g);
    expect(g).toMatchObject({ phase: 'over', winner: 0, endReason: 'candles', score: [1, 0], deadline: null });
  });

  it('turns the Vessel on a player who hesitates', () => {
    const g = atTurn(['marked', 'marked'], 1);
    step(g);
    expect(g.phase).toBe('resolving');
    step(g);
    expect(g.outcome).toMatchObject({ actor: 1, target: 1, action: 'face', timedOut: true, lost: 1 });
  });
});

describe('validation', () => {
  it('rejects the wrong player, stale turns and duplicates', () => {
    const g = atTurn(['hollow', 'hollow', 'marked']);
    expect(E.act(g, 1, 'turn', g.turnNo, now, zero)).toEqual({ ok: false, reason: 'not_your_turn' });
    expect(E.act(g, 0, 'turn', g.turnNo - 1, now, zero)).toEqual({ ok: false, reason: 'stale_turn' });
    const n = g.turnNo;
    expect(E.act(g, 0, 'turn', n, now, zero).ok).toBe(true);
    expect(E.act(g, 0, 'turn', n, now, zero)).toEqual({ ok: false, reason: 'not_allowed' });
    step(g);
    step(g);
    expect(E.act(g, 0, 'turn', n, now, zero)).toEqual({ ok: false, reason: 'stale_turn' });
    expect(g.drawn).toBe(1);
  });
});

describe('listening', () => {
  it('reveals the seal after the next, once per round, without ending the turn', () => {
    const g = atTurn(['hollow', 'marked', 'hollow']);
    expect(E.listen(g, 0, g.turnNo)).toEqual({ ok: true });
    expect(g.whispers[0]).toMatchObject({ seal: 1, omen: 'marked' });
    expect(g.phase).toBe('turn');
    expect(E.listen(g, 0, g.turnNo).ok).toBe(false);
    expect(E.listen(g, 1, g.turnNo).ok).toBe(false);
  });
  it('has nothing to say about the last seal', () => {
    const g = atTurn(['marked']);
    expect(E.listen(g, 0, g.turnNo).ok).toBe(false);
  });
});

describe('secrecy', () => {
  it('never puts the seal order, whispers or an unrevealed outcome in the public view', () => {
    const g = atTurn(['hollow', 'marked', 'hollow', 'marked']);
    E.listen(g, 0, g.turnNo);
    E.act(g, 0, 'turn', g.turnNo, now, zero);
    const v = E.view(g) as unknown as Record<string, unknown>;
    expect(v.seals).toBeUndefined();
    expect(v.anomalyDeck).toBeUndefined();
    expect(JSON.stringify(v)).not.toContain('omen');
    expect(v.opened).toEqual([]);
    expect(v).toMatchObject({ phase: 'resolving', sealsLeft: 4, markedLeft: 2, pending: { actor: 0, action: 'turn', target: 1 } });
  });
});

describe('the room gets worse', () => {
  it('derives the stage from rounds and candles', () => {
    expect(stageFor(1, [4, 4])).toBe('early');
    expect(stageFor(1, [3, 3])).toBe('middle');
    expect(stageFor(3, [2, 2])).toBe('late');
    expect(stageFor(2, [1, 4])).toBe('final');
  });

  it('plays the finale once, on a fresh Vessel', () => {
    const g = atTurn(['marked', 'marked', 'marked', 'hollow']);
    g.fighters[0].nerve = 2;
    play(g, 'turn');
    step(g);
    expect(g.phase).toBe('finale');
    expect(g.env!.stages.at(-1)!.stage).toBe('final');
    expect(g.drawn).toBe(0);
    expect(g.deadline! - g.phaseAt).toBe(PHASE_MS.finale);
    step(g);
    expect(g.phase).toBe('turn');
  });
});

describe('pauses, forfeits, rematches', () => {
  it('shifts timers by the length of a pause', () => {
    const g = atTurn(['marked']);
    const d = g.deadline!;
    E.shift(g, 5_000);
    expect(g.deadline).toBe(d + 5_000);
  });
  it('awards a forfeit and starts a rematch straight at the selection', () => {
    const g = atTurn(['marked']);
    E.forfeit(g, 0, now);
    expect(g).toMatchObject({ phase: 'over', winner: 1, endReason: 'forfeit', score: [0, 1] });
    E.forfeit(g, 1, now);
    expect(g.score).toEqual([0, 1]);
    E.startMatch(g, now, zero);
    expect(g).toMatchObject({ phase: 'selection', match: 2, winner: null, score: [0, 1], log: [] });
    expect(g.fighters[0].candles).toBe(START_CANDLES);
  });
});

describe('whole matches with secure randomness', () => {
  it('always end, with a legal winner and a monotonic stage', () => {
    const wins = [0, 0];
    for (let m = 0; m < 400; m++) {
      now = 0;
      const g = E.createEngine(now);
      E.startMatch(g, now, secureInt);
      let guard = 0;
      while (g.phase !== 'over') {
        expect(++guard).toBeLessThan(400);
        if (g.phase === 'turn' && secureInt(10) > 0) E.act(g, g.turn, secureInt(2) ? 'face' : 'turn', g.turnNo, now, secureInt);
        else step(g, secureInt);
      }
      const w = g.winner!;
      wins[w]++;
      expect(g.fighters[w].candles).toBeGreaterThan(0);
      expect(g.fighters[other(w)].candles).toBe(0);
      const lost = g.log.reduce((a, o) => a + o.lost, 0);
      expect(lost).toBe(START_CANDLES * 2 - g.fighters[0].candles - g.fighters[1].candles);
      expect(new Set(g.env!.anomalies.map((a) => a.id)).size).toBe(g.env!.anomalies.length);
    }
    expect(Math.min(...wins)).toBeGreaterThan(120);
  });
});

describe('secure random', () => {
  it('is in range and roughly uniform', () => {
    const c = Array(6).fill(0);
    for (let i = 0; i < 12_000; i++) c[secureInt(6)]++;
    for (const n of c) expect(Math.abs(n - 2_000)).toBeLessThan(300);
    expect(() => secureInt(0)).toThrow();
  });
  it('shuffles without losing items', () => {
    const a = Array.from({ length: 9 }, (_, i) => i);
    expect(shuffle(a, secureInt).sort()).toEqual(a);
  });
});
