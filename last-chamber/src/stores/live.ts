import type { Reaction } from '../../shared/protocol';
import type { Seat } from '../../shared/rules';

/**
 * Values that change every frame. Kept out of React on purpose: the scene, the audio engine and
 * the voice code read and write them directly, and nothing re-renders.
 */
export const live = {
  /** Where I am looking, radians. Positive yaw is left, positive pitch is up. */
  yaw: 0,
  pitch: 0,
  /** Where my opponent is looking, as last reported and as smoothed. */
  peerYaw: 0,
  peerPitch: 0,
  /** 0..1 loudness. */
  peerVoice: 0,
  myVoice: 0,
  /** Last gesture per seat, in server time. */
  gestures: [null, null] as [{ kind: Reaction; at: number } | null, { kind: Reaction; at: number } | null],
  setGesture(seat: Seat, kind: Reaction, at: number) {
    this.gestures[seat] = { kind, at };
  },
};
