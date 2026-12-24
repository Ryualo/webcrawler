import { create } from 'zustand';
import type { ChatMessage, JoinResult, MicState, PlayerView, RoomView, WhisperView } from '../../shared/protocol';
import { type Seat, other } from '../../shared/rules';

export type Connection = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

interface GameStore {
  session: JoinResult | null;
  connection: Connection;
  /** Why the connection ended for good, in words for the player. */
  closedReason: string | null;
  seat: Seat;
  room: RoomView | null;
  chat: ChatMessage[];
  whisper: WhisperView | null;
  peerMic: MicState;
  peerTalking: boolean;
  /** The last opponent seen, so the end screen can still name someone who has gone. */
  lastPeer: PlayerView | null;
}

export const EMPTY: GameStore = {
  session: null, connection: 'idle', closedReason: null, seat: 0, room: null, chat: [], whisper: null, peerMic: 'off', peerTalking: false, lastPeer: null,
};
export const useGame = create<GameStore>(() => EMPTY);
export const game = () => useGame.getState();

export const useMe = () => useGame((s) => s.room?.players[s.seat] ?? null);
export const usePeer = () => useGame((s) => s.room?.players[other(s.seat)] ?? null);
export const usePhase = () => useGame((s) => s.room?.game.phase ?? 'lobby');
