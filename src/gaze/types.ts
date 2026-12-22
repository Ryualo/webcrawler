export interface GazeStatus {
  phase: 'off' | 'starting' | 'running' | 'error';
  /** Why it stopped or cannot start, in words for the user. */
  error?: string;
  calibration: CalibrationReport | null;
  startedAt?: number;
}

export interface CalibrationReport {
  points: number;
  samples: number;
  /** Held-out average error in screen pixels. */
  errorPx: number;
  /** Rough angle at a normal viewing distance. */
  quality: 'good' | 'usable' | 'poor';
  at: number;
  screen: { w: number; h: number };
}

/** One estimate, in screen CSS pixels. x and y are null while uncalibrated. */
export interface GazeSample {
  t: number;
  face: boolean;
  x: number | null;
  y: number | null;
  confidence: number;
  /** Why confidence is low, when it is. */
  note?: 'no-face' | 'eyes-closed' | 'turned-away' | 'uncalibrated' | 'outside';
}
