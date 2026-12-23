import type { ScreenBox } from './rough';

export interface GazeStatus {
  phase: 'off' | 'starting' | 'running' | 'error';
  /** Why it stopped or cannot start, in words for the user. */
  error?: string;
  calibration: CalibrationReport | null;
  startedAt?: number;
}

export interface CalibrationReport {
  /** Over all rounds of training that were used. */
  points: number;
  samples: number;
  /** How many times it was trained. */
  round?: number;
  /** What it was off by before the last round. */
  before?: number;
  /** Held-out average error in screen pixels. */
  errorPx: number;
  /** Rough angle at a normal viewing distance. */
  quality: 'good' | 'usable' | 'poor';
  at: number;
  screen: ScreenBox;
}

/** One estimate, in desktop CSS pixels. x and y are null when there is nothing to go on. */
export interface GazeSample {
  t: number;
  face: boolean;
  x: number | null;
  y: number | null;
  confidence: number;
  /** From geometry and clicks, without calibration. */
  rough?: boolean;
  /** Typical miss in pixels: measured, or for a rough estimate that has not been checked yet, assumed. */
  errorPx?: number;
  /** False while `errorPx` is only an assumption. */
  measured?: boolean;
  /** Why confidence is low, when it is. */
  note?: 'no-face' | 'eyes-closed' | 'turned-away' | 'outside' | 'unfocused';
}
