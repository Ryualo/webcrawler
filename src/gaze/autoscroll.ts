/**
 * Decides whether the page may move. Scrolling needs positive evidence that the
 * reader has reached the lower part of the screen; every doubt means stay put.
 */
export interface ScrollInput {
  now: number;
  enabled: boolean;
  /** Latest estimate, viewport fraction 0..1, or null when lost or uncertain. */
  y: number | null;
  /** Milliseconds the gaze has rested on the same block. */
  dwellMs: number;
  /** True when the current block has had enough time to be read. */
  blockDone: boolean;
  lastManualAt: number;
  selecting: boolean;
  interacting: boolean;
  mediaPlaying: boolean;
  atEnd: boolean;
  resumeDelayMs: number;
}

export type ScrollDecision = { move: boolean; why: 'off' | 'lost' | 'manual' | 'selecting' | 'interacting' | 'media' | 'end' | 'reading' | 'settling' | 'moving' };

export class AutoScroll {
  private lowSince: number | null = null;
  private moving = false;

  decide(i: ScrollInput): ScrollDecision {
    const stop = (why: ScrollDecision['why']) => {
      this.lowSince = null;
      this.moving = false;
      return { move: false, why };
    };
    if (!i.enabled) return stop('off');
    if (i.selecting) return stop('selecting');
    if (i.interacting) return stop('interacting');
    if (i.mediaPlaying) return stop('media');
    if (i.now - i.lastManualAt < i.resumeDelayMs) return stop('manual');
    if (i.atEnd) return stop('end');
    if (i.y === null) return stop('lost');
    // Once moving, continue until the eyes are back in the upper half.
    if (i.y < (this.moving ? 0.42 : 0.62)) return stop('reading');
    if (!this.moving && i.dwellMs > 700 && !i.blockDone) return stop('reading');
    this.lowSince ??= i.now;
    if (!this.moving && i.now - this.lowSince < 600) return { move: false, why: 'settling' };
    this.moving = true;
    return { move: true, why: 'moving' };
  }
}
