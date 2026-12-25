import { DurableObject } from 'cloudflare:workers';
import type { Appearance } from '../../shared/characters';
import {
  CLOSE,
  PROTOCOL,
  RELAY_MAX_BYTES,
  type ChatMessage,
  type ClientMessage,
  type ErrorCode,
  type JoinResult,
  type RoomView,
  type ServerMessage,
} from '../../shared/protocol';
import { type Seat, other } from '../../shared/rules';
import type { Env } from '../env';
import * as engine from '../game-engine/engine';
import { secureInt } from '../game-engine/random';
import { saveMatch } from '../history/matches';
import { ConnectionLimits } from '../security/bucket';
import { randomToken, sameHash, sha256 } from '../security/tokens';
import { parseClientMessage } from '../security/validate';
import { iceServers } from '../signaling/ice';

interface PlayerRecord {
  name: string;
  appearance: Appearance;
  tokenHash: string;
  keyHash: string;
  ready: boolean;
  /** When this player was last seen going away; null while connected. */
  goneAt: number | null;
}

interface RoomState {
  code: string;
  players: [PlayerRecord | null, PlayerRecord | null];
  game: engine.Engine;
  paused: { at: number; claimAt: number } | null;
  /** Milliseconds each player has kept the match waiting. */
  absence: [number, number];
  /** Last match number written to history. */
  recorded: number;
}

const SEAT_HOLD_MS = 90_000;
const CLAIM_MS = 60_000;
const CLAIM_MIN_MS = 15_000;
const ROOM_TTL_MS = 30 * 60_000;
const CHAT_KEEP = 100;
/** A phone that loses signal says nothing. Ask after this much silence, and give up after twice as much. */
const SILENCE_MS = 10_000;

/**
 * One room, two seats. Uses hibernatable WebSockets and storage-backed state, so a match
 * survives refreshes, dropped connections and the object being moved or evicted.
 */
export class Room extends DurableObject<Env> {
  private state: RoomState | null = null;
  private chat: ChatMessage[] = [];
  private limits = new WeakMap<WebSocket, ConnectionLimits>();
  /** When each seat was last heard from. Starts afresh if the object was evicted. */
  private heard: [number, number] = [Date.now(), Date.now()];

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.state = (await ctx.storage.get<RoomState>('room')) ?? null;
      this.chat = (await ctx.storage.get<ChatMessage[]>('chat')) ?? [];
    });
  }

  // ---- called by the Worker -------------------------------------------------------------

  async create(code: string, name: string, appearance: Appearance, keyHash: string): Promise<JoinResult | null> {
    if (this.state) return null;
    this.state = { code, players: [null, null], game: this.newGame(Date.now()), paused: null, absence: [0, 0], recorded: 0 };
    return this.seatPlayer(0, name, appearance, keyHash);
  }

  async join(name: string, appearance: Appearance, keyHash: string): Promise<JoinResult | 'missing' | 'full'> {
    if (!this.state) return 'missing';
    const seat = this.state.players.findIndex((p) => !p);
    if (seat < 0) return 'full';
    return this.seatPlayer(seat as Seat, name, appearance, keyHash);
  }

  async status(token: string | null): Promise<{ exists: boolean; open: boolean; seat: Seat | null }> {
    if (!this.state) return { exists: false, open: false, seat: null };
    return { exists: true, open: this.state.players.some((p) => !p), seat: token ? await this.authorize(token) : null };
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
    const protocols = (request.headers.get('Sec-WebSocket-Protocol') ?? '').split(',').map((s) => s.trim());
    const [client, server] = Object.values(new WebSocketPair());
    const headers = { 'Sec-WebSocket-Protocol': PROTOCOL };
    const seat = this.state && protocols[0] === PROTOCOL && protocols[1] ? await this.authorize(protocols[1]) : null;
    if (seat === null) {
      // Accept, then close with a code the client can read; a failed handshake tells it nothing.
      server.accept();
      server.close(this.state ? CLOSE.unauthorized : CLOSE.roomGone, 'refused');
      return new Response(null, { status: 101, webSocket: client, headers });
    }
    for (const old of this.ctx.getWebSockets(String(seat))) old.close(CLOSE.replaced, 'connected elsewhere');
    this.ctx.acceptWebSocket(server, [String(seat)]);
    server.serializeAttachment({ seat });
    const now = Date.now();
    this.send(server, { t: 'welcome', seat, now, chat: this.chat, whisper: this.state!.game.whispers[seat] });
    this.onConnect(seat, server, now);
    await this.commit(now);
    return new Response(null, { status: 101, webSocket: client, headers });
  }

  // ---- sockets --------------------------------------------------------------------------

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    const seat = this.seatOf(ws);
    if (seat === null || !this.state) return ws.close(CLOSE.roomGone, 'gone');
    const now = Date.now();
    this.heard[seat] = now;
    let limits = this.limits.get(ws);
    if (!limits) this.limits.set(ws, (limits = new ConnectionLimits()));
    if (limits.flooding) return ws.close(CLOSE.flooding, 'flooding');

    if (typeof data !== 'string') {
      // Audio relay: forwarded to the other seat and nowhere else, never stored.
      if (this.env.AUDIO_RELAY === 'off' || data.byteLength < 4 || data.byteLength > RELAY_MAX_BYTES || !limits.allow('audio', now)) return;
      for (const peer of this.ctx.getWebSockets(String(other(seat)))) this.raw(peer, data);
      return;
    }
    const msg = parseClientMessage(data);
    if (!msg) return this.fail(ws, 'bad_message', 'Message not understood.');
    if (!limits.allow(msg.t, now)) {
      if (msg.t !== 'pose' && msg.t !== 'voice') this.fail(ws, 'rate_limited', 'Too fast.');
      return;
    }
    // Input can arrive just before a late alarm: settle anything already due first.
    if (!this.state.paused && engine.advance(this.state.game, now, secureInt)) {
      this.record(now);
      await this.commit(now);
    }
    if (await this.handle(ws, seat, msg, now)) await this.commit(now);
  }

  async webSocketClose(ws: WebSocket, code: number) {
    // 1005/1006 are reserved and cannot be echoed.
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {}
    await this.onGone(ws);
  }

  async webSocketError(ws: WebSocket) {
    await this.onGone(ws);
  }

  private async onGone(ws: WebSocket) {
    const seat = this.seatOf(ws);
    if (seat === null || !this.state?.players[seat] || this.connected(seat, ws)) return;
    const now = Date.now();
    this.markGone(seat, now);
    await this.commit(now);
  }

  private markGone(seat: Seat, now: number) {
    const s = this.state!;
    const p = s.players[seat];
    // The close event of a socket already given up on arrives late; it changes nothing.
    if (!p || p.goneAt !== null) return;
    p.goneAt = now;
    p.ready = false;
    if (engine.inMatch(s.game) && !s.paused) s.paused = { at: now, claimAt: now + Math.max(CLAIM_MIN_MS, CLAIM_MS - s.absence[seat]) };
  }

  private onConnect(seat: Seat, ws: WebSocket, now: number) {
    const s = this.state!;
    s.players[seat]!.goneAt = null;
    this.heard[seat] = now;
    // The other side starts a fresh peer connection with whoever just sat down.
    this.toPeer(seat, { t: 'signal', data: { reset: true } });
    if (s.paused && this.connected(0, null, seat === 0 ? ws : undefined) && this.connected(1, null, seat === 1 ? ws : undefined)) {
      const ms = now - s.paused.at;
      s.absence[seat] += ms;
      engine.shift(s.game, ms);
      s.paused = null;
    }
  }

  private async handle(ws: WebSocket, seat: Seat, m: ClientMessage, now: number): Promise<boolean> {
    const s = this.state!;
    const me = s.players[seat]!;
    const g = s.game;
    const reply = (r: engine.Result) => {
      if (!r.ok) this.fail(ws, r.reason, { not_your_turn: 'It is not your turn.', stale_turn: 'That turn has passed.', not_allowed: 'Not now.' }[r.reason]);
      return r.ok;
    };
    switch (m.t) {
      case 'ping':
        this.send(ws, { t: 'pong', c: m.c, s: now });
        return false;
      case 'ready': {
        if (engine.inMatch(g)) return false;
        me.ready = m.ready;
        if (s.players[0]?.ready && s.players[1]?.ready && this.connected(0) && this.connected(1)) {
          s.players[0].ready = s.players[1].ready = false;
          s.absence = [0, 0];
          engine.startMatch(g, now, secureInt);
        }
        return true;
      }
      case 'appearance':
        if (engine.inMatch(g)) return false;
        me.appearance = m.appearance;
        return true;
      case 'act':
        // The turn number makes this idempotent: a repeat of an accepted action is stale by then.
        if (s.paused) return reply({ ok: false, reason: 'not_allowed' });
        return reply(engine.act(g, seat, m.action, m.turnNo, now, secureInt));
      case 'listen': {
        if (s.paused) return reply({ ok: false, reason: 'not_allowed' });
        const ok = reply(engine.listen(g, seat, m.turnNo));
        if (ok) this.send(ws, { t: 'whisper', whisper: g.whispers[seat]! });
        return ok;
      }
      case 'skip': {
        if (s.paused || !engine.skipRules(g, seat, now)) return false;
        engine.advance(g, now, secureInt);
        return true;
      }
      case 'claim':
        if (!s.paused || now < s.paused.claimAt || this.connected(other(seat))) return false;
        s.paused = null;
        engine.forfeit(g, other(seat), now);
        this.record(now);
        return true;
      case 'leave':
        if (engine.inMatch(g)) {
          s.paused = null;
          engine.forfeit(g, seat, now);
          this.record(now);
        }
        this.vacate(seat, now);
        ws.close(CLOSE.left, 'left');
        return true;
      case 'chat':
      case 'react': {
        const message: ChatMessage = { id: (this.chat.at(-1)?.id ?? 0) + 1, seat, at: now, ...(m.t === 'chat' ? { text: m.text } : { reaction: m.reaction }) };
        this.chat = [...this.chat, message].slice(-CHAT_KEEP);
        void this.ctx.storage.put('chat', this.chat);
        this.broadcast({ t: 'chat', message });
        return false;
      }
      case 'pose':
      case 'voice':
        this.toPeer(seat, m);
        return false;
      case 'signal':
        this.toPeer(seat, { t: 'signal', data: m.data });
        return false;
      case 'ice': {
        const servers = await iceServers(this.env, `${s.code}-${seat}`);
        this.send(ws, { t: 'ice', servers, relayAvailable: this.env.AUDIO_RELAY !== 'off' });
        return false;
      }
    }
  }

  // ---- time -----------------------------------------------------------------------------

  async alarm() {
    const s = this.state;
    if (!s) return;
    const now = Date.now();
    this.checkSilence(now);
    if (!this.connected(0) && !this.connected(1) && now >= this.expiry()) {
      await this.ctx.storage.deleteAll();
      this.state = null;
      this.chat = [];
      return;
    }
    if (!s.paused) {
      engine.advance(s.game, now, secureInt);
      this.record(now);
    }
    if (!engine.inMatch(s.game)) {
      for (const seat of [0, 1] as Seat[]) {
        const p = s.players[seat];
        if (p?.goneAt && now - p.goneAt >= SEAT_HOLD_MS) this.vacate(seat, now);
      }
    }
    await this.commit(now);
  }

  /** Finds connections that died without a word, so the game pauses instead of waiting for them. */
  private checkSilence(now: number) {
    for (const seat of [0, 1] as Seat[]) {
      const quiet = now - this.heard[seat];
      if (quiet < SILENCE_MS || !this.connected(seat)) continue;
      for (const ws of this.ctx.getWebSockets(String(seat))) {
        if (quiet < SILENCE_MS * 2) this.send(ws, { t: 'probe' });
        else {
          ws.close(1001, 'silent');
          this.markGone(seat, now);
        }
      }
    }
  }

  private expiry() {
    return Math.max(0, ...this.state!.players.map((p) => p?.goneAt ?? 0)) + ROOM_TTL_MS;
  }

  /** Persist, schedule the next wake-up, tell both players. */
  private async commit(now: number) {
    const s = this.state;
    if (!s) return;
    await this.ctx.storage.put('room', s);
    const wake: number[] = [];
    if (!s.paused && s.game.deadline !== null) wake.push(s.game.deadline);
    for (const seat of [0, 1] as Seat[]) if (s.players[seat]?.goneAt === null) wake.push(this.heard[seat] + SILENCE_MS * (now - this.heard[seat] < SILENCE_MS ? 1 : 2));
    if (s.players.some((p) => p?.goneAt)) {
      if (!engine.inMatch(s.game)) for (const p of s.players) if (p?.goneAt) wake.push(p.goneAt + SEAT_HOLD_MS);
      wake.push(this.expiry());
    } else if (s.players.every((p) => !p)) wake.push(now + ROOM_TTL_MS);
    // Always strictly later: an alarm re-armed for the instant it is already running in is dropped,
    // which would freeze the match if one ever fires a touch early.
    if (wake.length) await this.ctx.storage.setAlarm(Math.max(Date.now() + 1, Math.ceil(Math.min(...wake))));
    else await this.ctx.storage.deleteAlarm();
    this.broadcast({ t: 'state', now, room: this.view() });
  }

  private newGame(now: number) {
    return engine.createEngine(now, Number(this.env.PACE ?? 1) || 1);
  }

  // ---- helpers --------------------------------------------------------------------------

  private async seatPlayer(seat: Seat, name: string, appearance: Appearance, keyHash: string): Promise<JoinResult> {
    const token = randomToken();
    const now = Date.now();
    // goneAt starts set: a seat that never connects is released like one that left.
    this.state!.players[seat] = { name, appearance, tokenHash: await sha256(token), keyHash, ready: false, goneAt: now };
    await this.commit(now);
    return { code: this.state!.code, token, seat };
  }

  private vacate(seat: Seat, now: number) {
    const s = this.state!;
    s.players[seat] = null;
    const rest = s.players[other(seat)];
    if (rest) rest.ready = false;
    // Whoever stays keeps the result on screen until they dismiss it; the next match is a new pairing.
    if (s.game.phase !== 'over') s.game = this.newGame(now);
    s.game.score = [0, 0];
    s.game.match = 0;
    s.recorded = 0;
    this.chat = [];
    void this.ctx.storage.delete('chat');
  }

  /** Writes a finished match to history, once. */
  private record(now: number) {
    const s = this.state!;
    const [a, b] = s.players;
    if (s.game.phase !== 'over' || s.recorded === s.game.match || !a || !b || s.game.winner === null) return;
    s.recorded = s.game.match;
    if (!this.env.DB) return;
    const m = {
      id: crypto.randomUUID(), startedAt: s.game.startedAt, endedAt: now, names: [a.name, b.name] as [string, string],
      keys: [a.keyHash, b.keyHash] as [string, string], winner: s.game.winner, reason: s.game.endReason!, rounds: s.game.round, log: s.game.log,
    };
    this.ctx.waitUntil(saveMatch(this.env.DB, m).catch((e) => console.warn('match not saved', String(e))));
  }

  private view(): RoomView {
    const s = this.state!;
    const player = (seat: Seat) => {
      const p = s.players[seat];
      const f = s.game.fighters[seat];
      return p && { seat, name: p.name, appearance: p.appearance, connected: p.goneAt === null, ready: p.ready, ...f };
    };
    const missing = ([0, 1] as Seat[]).filter((i) => s.players[i]?.goneAt != null);
    return { code: s.code, players: [player(0), player(1)], game: engine.view(s.game), paused: s.paused && { ...s.paused, missing } };
  }

  private async authorize(token: string): Promise<Seat | null> {
    if (token.length > 100) return null;
    const h = await sha256(token);
    for (const seat of [0, 1] as Seat[]) {
      const p = this.state?.players[seat];
      if (p && sameHash(p.tokenHash, h)) return seat;
    }
    return null;
  }

  private seatOf(ws: WebSocket): Seat | null {
    return (ws.deserializeAttachment() as { seat: Seat } | null)?.seat ?? null;
  }

  private connected(seat: Seat, except: WebSocket | null = null, plus?: WebSocket): boolean {
    return !!plus || this.ctx.getWebSockets(String(seat)).some((w) => w !== except && w.readyState === WebSocket.OPEN);
  }

  private raw(ws: WebSocket, data: string | ArrayBuffer) {
    try {
      ws.send(data);
    } catch {
      // Closing sockets throw; their close event does the bookkeeping.
    }
  }

  private send(ws: WebSocket, m: ServerMessage) {
    this.raw(ws, JSON.stringify(m));
  }

  private fail(ws: WebSocket, code: ErrorCode, message: string) {
    this.send(ws, { t: 'error', code, message });
  }

  private broadcast(m: ServerMessage) {
    const s = JSON.stringify(m);
    for (const ws of this.ctx.getWebSockets()) this.raw(ws, s);
  }

  private toPeer(seat: Seat, m: ServerMessage) {
    for (const ws of this.ctx.getWebSockets(String(other(seat)))) this.send(ws, m);
  }
}
