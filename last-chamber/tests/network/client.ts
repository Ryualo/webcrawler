import { PROTOCOL, type ClientMessage, type JoinResult, type RoomView, type ServerMessage } from '../../shared/protocol.ts';
import { PORT } from './worker.ts';

export const BASE = `http://127.0.0.1:${PORT}`;
type Of<T extends ServerMessage['t']> = Extract<ServerMessage, { t: T }>;

export const post = (path: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  fetch(BASE + path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } });

/** A real WebSocket client speaking the game's protocol. */
export class Player {
  ws!: WebSocket;
  seat = -1;
  room: RoomView | null = null;
  inbox: ServerMessage[] = [];
  binary: ArrayBuffer[] = [];
  closed: number | null = null;
  /** Stops answering, like a phone in a tunnel. */
  deaf = false;
  private waiters = new Set<() => void>();
  readonly session: JoinResult;
  constructor(session: JoinResult) {
    this.session = session;
  }

  static async create(name: string, playerKey?: string) {
    const r = await post('/api/rooms', { name, playerKey });
    return new Player((await r.json()) as JoinResult).connect();
  }
  static async join(code: string, name: string, playerKey?: string) {
    const r = await post(`/api/rooms/${code}/join`, { name, playerKey });
    if (!r.ok) throw Object.assign(new Error('join refused'), { status: r.status });
    return new Player((await r.json()) as JoinResult).connect();
  }
  static async pair(a = 'Ada', b = 'Bo') {
    const p = await Player.create(a);
    return [p, await Player.join(p.session.code, b)] as const;
  }

  async connect(token = this.session.token) {
    this.closed = null;
    const ws = new WebSocket(`${BASE.replace('http', 'ws')}/api/rooms/${this.session.code}/ws`, [PROTOCOL, token]);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') this.binary.push(e.data);
      else {
        const m = JSON.parse(e.data) as ServerMessage;
        this.inbox.push(m);
        if (m.t === 'probe' && !this.deaf) this.send({ t: 'ping', c: 0 });
        if (m.t === 'state') this.room = m.room;
        if (m.t === 'welcome') this.seat = m.seat;
      }
      for (const w of this.waiters) w();
    };
    ws.onclose = (e) => {
      if (this.ws === ws) this.closed = e.code;
      for (const w of this.waiters) w();
    };
    await this.until(() => this.closed !== null || this.inbox.some((m) => m.t === 'state'), 'first state');
    return this;
  }
  send(m: ClientMessage | Record<string, unknown>) {
    this.ws.send(JSON.stringify(m));
  }
  until(test: () => unknown, what = 'condition', ms = 15_000): Promise<void> {
    if (test()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const check = () => {
        if (!test()) return;
        clearTimeout(timer);
        this.waiters.delete(check);
        resolve();
      };
      const timer = setTimeout(() => {
        this.waiters.delete(check);
        reject(new Error(`timed out waiting for ${what}; phase ${this.room?.game.phase}, closed ${this.closed}`));
      }, ms);
      this.waiters.add(check);
    });
  }
  async next<T extends ServerMessage['t']>(t: T, test: (m: Of<T>) => boolean = () => true): Promise<Of<T>> {
    let found: Of<T> | undefined;
    await this.until(() => (found = this.inbox.find((m) => m.t === t && test(m as Of<T>)) as Of<T> | undefined), t);
    return found!;
  }
  phase(p: string, ms = 30_000) {
    return this.until(() => this.room?.game.phase === p, `phase ${p}`, ms);
  }
  get game() {
    return this.room!.game;
  }
  count(t: string) {
    return this.inbox.filter((m) => m.t === t).length;
  }
}

/** Ready up, skip the rules and stop at the first turn. */
export async function toFirstTurn(a: Player, b: Player) {
  a.send({ t: 'ready', ready: true });
  b.send({ t: 'ready', ready: true });
  await Promise.all([a.phase('rules'), b.phase('rules')]);
  a.send({ t: 'skip' });
  b.send({ t: 'skip' });
  await Promise.all([a.phase('turn'), b.phase('turn')]);
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
