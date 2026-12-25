import { CLOSE, PROTOCOL, type ClientMessage, type JoinResult, type ServerMessage, type SignalData } from '../../shared/protocol';
import { other } from '../../shared/rules';
import { EMPTY, game, useGame } from '../stores/game';
import { live } from '../stores/live';
import { toast, useUi } from '../stores/ui';
import { API_BASE } from './api';
import { addSample, seedClock } from './clock';
import { clearSession, saveSession } from './session';

type Handlers = {
  signal: (d: SignalData) => void;
  ice: (m: Extract<ServerMessage, { t: 'ice' }>) => void;
  audio: (data: ArrayBuffer) => void;
  peerVoice: (m: Extract<ServerMessage, { t: 'voice' }>) => void;
  open: () => void;
  end: () => void;
};

const REASONS: Record<number, string> = {
  [CLOSE.replaced]: 'This seat was opened in another tab or device.',
  [CLOSE.unauthorized]: 'This seat no longer belongs to you.',
  [CLOSE.roomGone]: 'The chamber has been sealed. It no longer exists.',
  [CLOSE.flooding]: 'The server cut the connection.',
};

/** The one socket to the room. Owns reconnection; everything else just sends and listens. */
class Connection {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private retry = 0;
  private pinger = 0;
  private lastHeard = 0;
  private handlers: Partial<Handlers> = {};

  on<K extends keyof Handlers>(k: K, fn: Handlers[K]) {
    this.handlers[k] = fn;
  }

  start(session: JoinResult) {
    this.stop();
    saveSession(session);
    useGame.setState({ ...EMPTY, session, seat: session.seat, connection: 'connecting' });
    this.attempt = 0;
    this.connect();
  }

  /** Leave for good: gives up the seat. */
  leave() {
    this.send({ t: 'leave' });
    clearSession();
    this.stop();
    useGame.setState(EMPTY);
  }

  stop() {
    clearTimeout(this.retry);
    clearInterval(this.pinger);
    const ws = this.ws;
    this.ws = null;
    // Let a queued "leave" go out first.
    if (ws) setTimeout(() => ws.close(), 150);
    this.handlers.end?.();
  }

  send(m: ClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }
  sendBinary(b: ArrayBuffer) {
    // Late audio is useless audio: drop it rather than queue it.
    if (this.ws?.readyState === WebSocket.OPEN && this.ws.bufferedAmount < 24_000) this.ws.send(b);
  }

  /** Reconnect now instead of waiting out the backoff (tab shown again, network back). */
  nudge() {
    if (this.ws?.readyState === WebSocket.CONNECTING) return;
    if (game().connection === 'reconnecting') {
      clearTimeout(this.retry);
      this.connect();
    } else if (this.ws && performance.now() - this.lastHeard > 12_000) this.connect();
  }

  private connect() {
    const { session } = game();
    if (!session) return;
    const old = this.ws;
    this.ws = null;
    old?.close();
    const base = API_BASE || location.origin;
    const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/api/rooms/${session.code}/ws`, [PROTOCOL, session.token]);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.lastHeard = performance.now();
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.lastHeard = performance.now();
      if (typeof e.data === 'string') this.receive(JSON.parse(e.data));
      else this.handlers.audio?.(e.data);
    };
    ws.onclose = (e) => gone(e.code);
    const gone = (code: number) => {
      if (this.ws !== ws) return;
      clearInterval(this.pinger);
      this.ws = null;
      if (REASONS[code]) {
        // A replaced tab must not wipe the seat the newer tab is using.
        if (code !== CLOSE.replaced) clearSession();
        this.handlers.end?.();
        useGame.setState({ ...EMPTY, connection: 'closed', closedReason: REASONS[code] });
        return;
      }
      useGame.setState({ connection: 'reconnecting' });
      const wait = Math.min(8_000, 400 * 1.7 ** this.attempt++) * (0.8 + Math.random() * 0.4);
      this.retry = window.setTimeout(() => this.connect(), wait);
    };
    clearInterval(this.pinger);
    let beats = 0;
    this.pinger = window.setInterval(() => {
      // On a dead network the browser can wait a long time for the other end to agree to close.
      if (performance.now() - this.lastHeard > 14_000 || ws.readyState === WebSocket.CLOSING) {
        ws.close();
        gone(1006);
      }
      else if (beats++ < 6 || beats % 4 === 0) this.send({ t: 'ping', c: performance.now() });
    }, 1_000);
  }

  private receive(m: ServerMessage) {
    switch (m.t) {
      case 'welcome':
        this.attempt = 0;
        seedClock(m.now);
        this.send({ t: 'ping', c: performance.now() });
        useGame.setState({ seat: m.seat, chat: m.chat, whisper: m.whisper, connection: 'open' });
        this.handlers.open?.();
        break;
      case 'probe':
        // Answered from the message handler because timers are throttled in background tabs.
        this.send({ t: 'ping', c: performance.now() });
        break;
      case 'pong':
        addSample(m.c, m.s);
        break;
      case 'state': {
        const peer = m.room.players[other(game().seat)];
        useGame.setState((s) => ({
          room: m.room,
          lastPeer: peer ?? s.lastPeer,
          ...(peer?.connected ? {} : { peerMic: 'off' as const, peerTalking: false }),
          whisper: s.whisper && s.whisper.match === m.room.game.match && s.whisper.round === m.room.game.round ? s.whisper : null,
        }));
        break;
      }
      case 'whisper':
        useGame.setState({ whisper: m.whisper });
        break;
      case 'chat': {
        useGame.setState((s) => ({ chat: [...s.chat, m.message].slice(-100) }));
        if (m.message.reaction) live.setGesture(m.message.seat, m.message.reaction, m.message.at);
        if (m.message.seat !== game().seat && !useUi.getState().chatOpen) useUi.setState((s) => ({ unread: s.unread + 1 }));
        break;
      }
      case 'pose':
        live.peerYaw = m.yaw;
        live.peerPitch = m.pitch;
        break;
      case 'voice':
        useGame.setState({ peerMic: m.mic, peerTalking: m.talking });
        this.handlers.peerVoice?.(m);
        break;
      case 'signal':
        this.handlers.signal?.(m.data);
        break;
      case 'ice':
        this.handlers.ice?.(m);
        break;
      case 'error':
        if (m.code !== 'stale_turn') toast(m.message);
        break;
    }
  }
}

export const connection = new Connection();

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => connection.nudge());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && connection.nudge());
}
