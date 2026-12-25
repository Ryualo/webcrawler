import { describe, expect, it } from 'vitest';
import { CLOSE, isCode } from '../../shared/protocol';
import { BASE, Player, post, sleep } from './client';

describe.concurrent('rooms', () => {
  it('creates a room with a valid code and seats the host', async () => {
    const a = await Player.create('  Ada\u202e  ');
    expect(isCode(a.session.code)).toBe(true);
    expect(a.seat).toBe(0);
    expect(a.room!.players[0]).toMatchObject({ name: 'Ada', connected: true, ready: false });
    expect(a.room!.players[1]).toBeNull();
  });

  it('refuses unknown and malformed codes', async () => {
    expect((await post('/api/rooms/ZZZZZZ/join')).status).toBe(404);
    expect((await post('/api/rooms/nope/join')).status).toBe(400);
    expect((await fetch(`${BASE}/api/rooms/ZZZZZZ`).then((r) => r.json()))).toMatchObject({ exists: false });
  });

  it('holds exactly two players and rejects a third', async () => {
    const [a, b] = await Player.pair();
    await a.until(() => a.room?.players[1]?.connected);
    expect(b.seat).toBe(1);
    const third = await post(`/api/rooms/${a.session.code}/join`, { name: 'Cy' });
    expect(third.status).toBe(409);
    expect(await third.json()).toMatchObject({ error: 'full' });
  });

  it('gives simultaneous joiners one seat between them', async () => {
    const a = await Player.create('Ada');
    const r = await Promise.all(Array.from({ length: 6 }, () => post(`/api/rooms/${a.session.code}/join`)));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409, 409, 409, 409, 409]);
  });

  it('refuses sockets without a valid token', async () => {
    const a = await Player.create('Ada');
    const thief = new Player(a.session);
    await thief.connect('not-the-token');
    expect(thief.closed).toBe(CLOSE.unauthorized);
    expect(thief.inbox).toHaveLength(0);
  });

  it('does not let another website use the API', async () => {
    expect((await post('/api/rooms', {}, { Origin: 'https://evil.example' })).status).toBe(403);
  });

  it('never sends tokens or hashes to the room', async () => {
    const [a, b] = await Player.pair();
    await a.until(() => a.room?.players[1]);
    const seen = JSON.stringify([a.inbox, b.inbox]);
    expect(seen).not.toContain(b.session.token);
    expect(seen).not.toMatch(/[0-9a-f]{64}/);
  });

  it('syncs appearance and starts only when both are ready', async () => {
    const [a, b] = await Player.pair();
    b.send({ t: 'appearance', appearance: { body: 'porter', outfit: 'knit', dye: 'rust' } });
    await a.until(() => a.room?.players[1]?.appearance.body === 'porter');
    a.send({ t: 'ready', ready: true });
    await b.until(() => b.room?.players[0]?.ready);
    await sleep(200);
    expect(b.game.phase).toBe('lobby');
    b.send({ t: 'ready', ready: true });
    await Promise.all([a.phase('entering'), b.phase('entering')]);
    expect(a.game.env).toEqual(b.game.env);
  });

  it('moves a session to a newer tab', async () => {
    const a = await Player.create('Ada');
    const again = await new Player(a.session).connect();
    // Node reports the close code only once TCP is torn down, which local workerd puts off; the
    // browser tests check the code and what the player is told.
    for (let i = 0; i < 50 && a.ws.readyState === WebSocket.OPEN; i++) await sleep(50);
    expect(a.ws.readyState).not.toBe(WebSocket.OPEN);
    expect(again.seat).toBe(0);
    await sleep(150);
    expect(again.room!.players[0]!.connected).toBe(true);
  });

  it('frees a seat when a player leaves the lobby', async () => {
    const [a, b] = await Player.pair();
    b.send({ t: 'leave' });
    await b.until(() => b.closed === CLOSE.left);
    await a.until(() => a.room?.players[1] === null);
    const c = await Player.join(a.session.code, 'Cy');
    expect(c.seat).toBe(1);
  });
});

describe.concurrent('messages', () => {
  it('delivers chat and reactions to both players, in order, with timestamps', async () => {
    const [a, b] = await Player.pair();
    a.send({ t: 'chat', text: 'do you hear that' });
    b.send({ t: 'react', reaction: 'nod' });
    await a.until(() => a.count('chat') === 2);
    await b.until(() => b.count('chat') === 2);
    const m = await b.next('chat');
    expect(m.message).toMatchObject({ seat: 0, text: 'do you hear that' });
    expect(Math.abs(m.message.at - Date.now())).toBeLessThan(5_000);
  });

  it('keeps chat inside its room', async () => {
    const [[a, b], [c, d]] = await Promise.all([Player.pair(), Player.pair()]);
    a.send({ t: 'chat', text: 'secret-7431' });
    await b.next('chat');
    await sleep(200);
    expect(JSON.stringify([c.inbox, d.inbox])).not.toContain('secret-7431');
  });

  it('restores chat after a refresh', async () => {
    const [a, b] = await Player.pair();
    a.send({ t: 'chat', text: 'still here' });
    await b.next('chat');
    b.ws.close();
    const back = await new Player(b.session).connect();
    expect((await back.next('welcome')).chat.at(-1)).toMatchObject({ text: 'still here' });
  });

  it('rate limits chat', async () => {
    const [a, b] = await Player.pair();
    for (let i = 0; i < 30; i++) a.send({ t: 'chat', text: `spam ${i}` });
    await a.next('error', (m) => m.code === 'rate_limited');
    await sleep(200);
    expect(b.count('chat')).toBeLessThan(12);
  });

  it('relays signaling, pose, voice state and audio only to the opponent', async () => {
    const [a, b] = await Player.pair();
    a.send({ t: 'signal', data: { candidate: { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 } } });
    a.send({ t: 'pose', yaw: 0.4, pitch: -0.1 });
    a.send({ t: 'voice', mic: 'live', talking: true, relay: false });
    a.ws.send(new Uint8Array(642).fill(7));
    a.ws.send(new Uint8Array(5000));
    expect((await b.next('signal', (m) => 'candidate' in m.data)).data).toMatchObject({ candidate: { candidate: 'candidate:1' } });
    expect(await b.next('pose')).toMatchObject({ yaw: 0.4, pitch: -0.1 });
    expect(await b.next('voice')).toMatchObject({ mic: 'live', talking: true });
    await b.until(() => b.binary.length === 1, 'audio');
    await sleep(150);
    expect(b.binary).toHaveLength(1);
    expect(a.binary).toHaveLength(0);
    expect(a.count('pose') + a.count('voice')).toBe(0);
  });

  it('hands out ICE servers over the authenticated socket', async () => {
    const a = await Player.create('Ada');
    a.send({ t: 'ice' });
    const m = await a.next('ice');
    expect(JSON.stringify(m.servers)).toContain('stun:');
    expect(m.relayAvailable).toBe(true);
  });

  it('notices a connection that died without a word', async () => {
    const [a, b] = await Player.pair();
    b.deaf = true;
    await a.until(() => a.room?.players[1]?.connected === false, 'peer marked as gone', 28_000);
    // The one that still answers is left alone.
    expect(a.closed).toBeNull();
    expect(a.count('probe')).toBeGreaterThan(0);
    await b.connect();
    await a.until(() => a.room?.players[1]?.connected, 'peer back');
  }, 35_000);

  it('survives garbage', async () => {
    const a = await Player.create('Ada');
    a.ws.send('}{');
    a.send({ t: 'act', action: 'explode' });
    await a.next('error', (m) => m.code === 'bad_message');
    a.send({ t: 'ping', c: 5 });
    expect(await a.next('pong')).toMatchObject({ c: 5 });
  });
});
