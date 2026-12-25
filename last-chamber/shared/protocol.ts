import type { Appearance } from './characters';
import type { Action, Omen, Phase, Seat, Stage } from './rules';
import type { EnvState } from './timeline';

export const PROTOCOL = 'last-chamber.v1';
/** No 0/O, 1/I/L: codes get read aloud. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LENGTH = 6;
export const NAME_MAX = 16;
export const CHAT_MAX = 280;

export const normalizeCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);
export const isCode = (s: string) => s.length === CODE_LENGTH && [...s].every((c) => CODE_ALPHABET.includes(c));

export const REACTIONS = {
  nod: 'nods',
  shake: 'shakes their head',
  tap: 'taps the table',
  lean: 'leans in',
  stare: 'stares',
  sigh: 'lets out a breath',
} as const;
export type Reaction = keyof typeof REACTIONS;

export type MicState = 'off' | 'muted' | 'live';

export interface PlayerView {
  seat: Seat;
  name: string;
  appearance: Appearance;
  connected: boolean;
  ready: boolean;
  candles: number;
  nerve: number;
  /** Listens left this round. */
  whispers: number;
}

export interface OutcomeView {
  turnNo: number;
  actor: Seat;
  action: Action;
  target: Seat;
  omen: Omen;
  /** Candles that went out. */
  lost: number;
  nerveGained: number;
  nerveSpent: number;
  timedOut: boolean;
}

/** Everything both players are allowed to know. The order of the seals is never in here. */
export interface GameView {
  phase: Phase;
  phaseAt: number;
  /** When the phase ends by itself, if it does. */
  deadline: number | null;
  match: number;
  round: number;
  turnNo: number;
  turn: Seat;
  sealsTotal: number;
  sealsLeft: number;
  markedLeft: number;
  opened: Omen[];
  /** Committed action, without its result, while it resolves. */
  pending: { actor: Seat; action: Action; target: Seat; power: number } | null;
  outcome: OutcomeView | null;
  stage: Stage;
  env: EnvState | null;
  winner: Seat | null;
  endReason: 'candles' | 'forfeit' | null;
  score: [number, number];
  skips: [boolean, boolean];
  log: OutcomeView[];
}

export interface RoomView {
  code: string;
  players: [PlayerView | null, PlayerView | null];
  game: GameView;
  paused: { at: number; missing: Seat[]; claimAt: number } | null;
}

export interface ChatMessage {
  id: number;
  seat: Seat;
  at: number;
  text?: string;
  reaction?: Reaction;
}

/** `gen` ties answers and candidates to the offer they belong to, so stale ones can be dropped. */
export type SignalData =
  | { gen: number; description: { type: 'offer' | 'answer' | 'pranswer' | 'rollback'; sdp?: string } }
  | { gen: number; candidate: { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null; usernameFragment?: string | null } | null }
  | { reset: true };

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export type ClientMessage =
  | { t: 'ping'; c: number }
  | { t: 'ready'; ready: boolean }
  | { t: 'appearance'; appearance: Appearance }
  | { t: 'act'; action: Action; turnNo: number; id: string }
  | { t: 'listen'; turnNo: number }
  | { t: 'skip' }
  | { t: 'claim' }
  | { t: 'leave' }
  | { t: 'chat'; text: string }
  | { t: 'react'; reaction: Reaction }
  | { t: 'pose'; yaw: number; pitch: number }
  | { t: 'voice'; mic: MicState; talking: boolean; relay: boolean }
  | { t: 'signal'; data: SignalData }
  | { t: 'ice' };

export type ServerMessage =
  | { t: 'welcome'; seat: Seat; now: number; chat: ChatMessage[]; whisper: WhisperView | null }
  | { t: 'pong'; c: number; s: number }
  /** "Are you there?" Any answer will do. */
  | { t: 'probe' }
  | { t: 'state'; now: number; room: RoomView }
  | { t: 'whisper'; whisper: WhisperView }
  | { t: 'chat'; message: ChatMessage }
  | { t: 'pose'; yaw: number; pitch: number }
  | { t: 'voice'; mic: MicState; talking: boolean; relay: boolean }
  | { t: 'signal'; data: SignalData }
  | { t: 'ice'; servers: IceServer[]; relayAvailable: boolean }
  | { t: 'error'; code: ErrorCode; message: string };

/** Private to the player who listened: the omen of a given draw in this round. */
export interface WhisperView {
  match: number;
  round: number;
  /** 0-based index of the seal within the round. */
  seal: number;
  omen: Omen;
}

export type ErrorCode = 'rate_limited' | 'bad_message' | 'not_your_turn' | 'stale_turn' | 'not_allowed';

/** WebSocket close codes the client acts on. */
export const CLOSE = { replaced: 4001, left: 4002, unauthorized: 4003, roomGone: 4004, flooding: 4008 } as const;

export interface JoinResult {
  code: string;
  token: string;
  seat: Seat;
}

/** Relay audio frames are binary: [uint16 sequence][mu-law samples @ 16 kHz]. */
export const RELAY_RATE = 16_000;
export const RELAY_FRAME = 640;
export const RELAY_MAX_BYTES = 2 + RELAY_FRAME * 2;
