import { describe, expect, it } from 'vitest';
import { START_CANDLES } from '../../shared/rules';
import { BASE, Player, sleep, toFirstTurn } from './client';

const turnOf = (a: Player, b: Player) => (a.game.turn === a.seat ? [a, b] : [b, a]) as [Player, Player];

describe.concurrent('a match over real sockets', () => {
  it('validates turns, shares outcomes and keeps the seals secret', async () => {
    const [a, b] = await Player.pair();
    await toFirstTurn(a, b);
    const [active, idle] = turnOf(a, b);
    const turnNo = active.game.turnNo;

    idle.send({ t: 'act', action: 'turn', turnNo, id: 'x' });
    expect((await idle.next('error')).code).toBe('not_your_turn');

    active.send({ t: 'listen', turnNo });
    const w = (await active.next('whisper')).whisper;
    expect(['hollow', 'marked']).toContain(w.omen);

    for (let i = 0; i < 3; i++) active.send({ t: 'act', action: 'face', turnNo, id: 'same' });
    await Promise.all([a.phase('resolving'), b.phase('resolving')]);
    expect(idle.game.pending).toMatchObject({ actor: active.seat, action: 'face', target: active.seat });
    expect(idle.game.outcome).toBeNull();
    await Promise.all([a.phase('outcome'), b.phase('outcome')]);
    expect(a.game).toEqual(b.game);
    expect(a.game.log).toHaveLength(1);
    expect(a.game.opened).toHaveLength(1);
    // The opponent knows you listened, and not what you heard.
    expect(idle.count('whisper')).toBe(0);
    expect(idle.room!.players[active.seat]!.whispers).toBe(0);
    for (const m of [...a.inbox, ...b.inbox]) if (m.t === 'state') expect(m.room.game).not.toHaveProperty('seals');
  });

  it('pauses on a disconnect, keeps everything, and resumes', async () => {
    const [a, b] = await Player.pair();
    await toFirstTurn(a, b);
    const before = structuredClone(a.game);
    b.ws.close();
    await a.until(() => a.room?.paused, 'pause');
    expect(a.room!.paused!.missing).toEqual([b.seat]);
    const [active] = turnOf(a, b);
    if (active === a) {
      a.send({ t: 'act', action: 'face', turnNo: a.game.turnNo, id: 'p' });
      expect((await a.next('error')).code).toBe('not_allowed');
    }
    a.send({ t: 'claim' });
    await sleep(1_100);
    expect(a.game.phase).toBe('turn');
    const back = await new Player(b.session).connect();
    await a.until(() => a.room?.paused === null, 'resume');
    expect(back.seat).toBe(b.seat);
    expect(back.game).toMatchObject({ round: before.round, turnNo: before.turnNo, turn: before.turn, sealsLeft: before.sealsLeft });
    expect(back.game.deadline! - before.deadline!).toBeGreaterThan(1_000);
    back.send({ t: 'ping', c: 1 });
    await back.next('pong');
  });

  it('ends by forfeit when a player walks out, and records it for both', async () => {
    const keys = ['ada-key-'.padEnd(24, 'a'), 'bo-key--'.padEnd(24, crypto.randomUUID())];
    const a = await Player.create('Ada', keys[0]);
    const b = await Player.join(a.session.code, 'Bo', keys[1]);
    await toFirstTurn(a, b);
    b.send({ t: 'leave' });
    await a.phase('over');
    expect(a.game).toMatchObject({ winner: a.seat, endReason: 'forfeit' });
    await sleep(300);
    const get = async (k: string) => (await (await fetch(`${BASE}/api/history`, { headers: { Authorization: `Player ${k}` } })).json()) as { matches: Record<string, unknown>[] };
    expect((await get(keys[1])).matches[0]).toMatchObject({ opponent: 'Ada', won: false, reason: 'forfeit' });
    expect((await get('someone-elses-key-000000')).matches).toEqual([]);
  });

  it('plays a whole match to the end, then a rematch', async () => {
    const [a, b] = await Player.pair();
    await toFirstTurn(a, b);
    // Always turning the Vessel ends the match as fast as the rules allow.
    const drive = (p: Player) => {
      let done = 0;
      const act = () => {
        const g = p.room?.game;
        if (g?.phase === 'turn' && g.turn === p.seat && g.turnNo > done) {
          done = g.turnNo;
          p.send({ t: 'act', action: 'turn', turnNo: g.turnNo, id: `t${g.turnNo}` });
        }
        return g?.phase === 'over';
      };
      return p.until(act, 'the end', 50_000);
    };
    await Promise.all([drive(a), drive(b)]);
    expect(a.game).toEqual(b.game);
    const w = a.game.winner!;
    expect(a.room!.players[w]!.candles).toBeGreaterThan(0);
    expect(a.room!.players[1 - w]!.candles).toBe(0);
    expect(a.game.log.reduce((n, o) => n + o.lost, 0)).toBeGreaterThanOrEqual(START_CANDLES);
    expect(a.game.env!.stages.at(-1)!.stage).toBe('final');
    expect(a.inbox.some((m) => m.t === 'state' && m.room.game.phase === 'finale')).toBe(true);
    a.send({ t: 'ready', ready: true });
    b.send({ t: 'ready', ready: true });
    await Promise.all([a.phase('selection'), b.phase('selection')]);
    expect(a.game).toMatchObject({ match: 2, log: [] });
    expect(a.game.score[w]).toBe(1);
  });
});
