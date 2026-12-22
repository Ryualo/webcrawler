/**
 * What the spider is doing, and how that looks. Behaviour is a function of what
 * SPIDAR and the reader are doing; nothing here is random.
 */
export type SpiderState =
  | 'idle' | 'sleeping' | 'exploring' | 'crawling' | 'reading' | 'following' | 'thinking'
  | 'analyzing' | 'discovering' | 'highlighting' | 'learning' | 'warning' | 'interacting';

export interface Signals {
  /** Set while something is true. */
  crawling: boolean;
  exploring: boolean;
  reading: boolean;
  following: boolean;
  thinking: boolean;
  analyzing: boolean;
  highlighting: boolean;
  interacting: boolean;
  /** Milliseconds since the reader last did anything on this page. */
  quietMs: number;
  sleepAfterMs: number;
}

export type Moment = 'discovering' | 'learning' | 'warning';
const MOMENT_MS: Record<Moment, number> = { discovering: 1100, learning: 1500, warning: 2600 };

export interface Pose {
  spread: number;
  raise: number;
  tap: number;
  crouch: number;
  breathHz: number;
  breathAmp: number;
  scan: number;
  glow: number;
  eyes: number;
  opacity: number;
  /** 0 = cyan, 1 = amber. */
  alert: number;
  /** Light travelling from the feet to the body. */
  draw: number;
  speed: number;
}

const P = (p: Partial<Pose>): Pose => ({ spread: 1, raise: 0, tap: 0, crouch: 0, breathHz: 0.28, breathAmp: 1, scan: 0, glow: 0.3, eyes: 0.8, opacity: 1, alert: 0, draw: 0, speed: 1, ...p });

export const POSES: Record<SpiderState, Pose> = {
  idle: P({}),
  sleeping: P({ spread: 0.6, crouch: 0.8, breathHz: 0.12, breathAmp: 1.5, glow: 0.05, eyes: 0.08, opacity: 0.6 }),
  exploring: P({ scan: 0.8, glow: 0.35, speed: 0.8 }),
  crawling: P({ spread: 1.03, scan: 0.25, breathHz: 0.6, eyes: 1, glow: 0.4, speed: 1.25 }),
  reading: P({ crouch: 0.15, scan: 1, eyes: 1, glow: 0.35, speed: 0.6 }),
  following: P({ scan: 0.3, eyes: 1, glow: 0.35, speed: 1 }),
  thinking: P({ spread: 0.92, tap: 1, crouch: 0.2, breathHz: 0.8, breathAmp: 1.3, glow: 0.65, eyes: 0.9 }),
  analyzing: P({ spread: 1.1, crouch: 0.5, breathHz: 0.55, glow: 0.8, eyes: 1, scan: 0.5, draw: 0.5 }),
  discovering: P({ spread: 1.12, raise: 1, glow: 1, eyes: 1, breathHz: 0.9 }),
  highlighting: P({ spread: 1.05, crouch: 0.3, glow: 0.6, eyes: 1 }),
  learning: P({ spread: 0.95, crouch: 0.6, breathHz: 0.7, breathAmp: 1.6, glow: 0.9, draw: 1, eyes: 0.9 }),
  warning: P({ spread: 1.16, raise: 0.8, crouch: 0.35, breathHz: 1.1, glow: 0.8, eyes: 1, alert: 1 }),
  interacting: P({ spread: 0.88, glow: 0.55, eyes: 1, breathHz: 0.35 })
};

/** Shortest time a state holds before a lower-priority one may replace it. */
const HOLD_MS: Partial<Record<SpiderState, number>> = { thinking: 700, analyzing: 700, highlighting: 900, reading: 500, crawling: 300, exploring: 600, following: 400 };

const RANK: SpiderState[] = ['idle', 'sleeping', 'exploring', 'following', 'reading', 'crawling', 'highlighting', 'thinking', 'analyzing', 'learning', 'discovering', 'warning', 'interacting'];

export function choose(s: Signals, moment: Moment | null): SpiderState {
  if (s.interacting) return 'interacting';
  if (moment) return moment;
  if (s.analyzing) return 'analyzing';
  if (s.thinking) return 'thinking';
  if (s.highlighting) return 'highlighting';
  if (s.crawling) return 'crawling';
  if (s.reading) return 'reading';
  if (s.following) return 'following';
  if (s.exploring) return 'exploring';
  return s.quietMs > s.sleepAfterMs ? 'sleeping' : 'idle';
}

export class Behavior {
  state: SpiderState = 'idle';
  pose: Pose = { ...POSES.idle };
  private since = 0;
  private moment: { kind: Moment; until: number } | null = null;
  constructor(private onChange: (s: SpiderState, from: SpiderState) => void = () => undefined) {}

  /** Something just happened. A more urgent moment is never cut short by a lesser one. */
  happen(kind: Moment, now: number) {
    const cur = this.moment && this.moment.until > now ? this.moment.kind : null;
    if (cur && RANK.indexOf(cur) > RANK.indexOf(kind)) return;
    this.moment = { kind, until: now + MOMENT_MS[kind] };
  }

  update(s: Signals, now: number, dt: number) {
    if (this.moment && now >= this.moment.until) this.moment = null;
    const next = choose(s, this.moment?.kind ?? null);
    if (next !== this.state) {
      const held = now - this.since >= (HOLD_MS[this.state] ?? 0);
      if (held || RANK.indexOf(next) > RANK.indexOf(this.state)) {
        const from = this.state;
        this.state = next;
        this.since = now;
        this.onChange(next, from);
      }
    }
    // Poses blend; quick into alert states, slow into sleep.
    const rate = this.state === 'sleeping' ? 1.2 : this.state === 'discovering' || this.state === 'warning' ? 11 : 5;
    const k = 1 - Math.exp(-dt * rate), goal = POSES[this.state];
    for (const key of Object.keys(goal) as (keyof Pose)[]) this.pose[key] += (goal[key] - this.pose[key]) * k;
  }

  /** True once nothing visible is changing, so the animation loop may stop. */
  settled(): boolean {
    const g = POSES[this.state];
    return (Object.keys(g) as (keyof Pose)[]).every((k) => Math.abs(g[k] - this.pose[k]) < 0.01);
  }
}

export const describeState: Record<SpiderState, string> = {
  idle: 'Resting', sleeping: 'Asleep', exploring: 'Exploring the page', crawling: 'Crawling', reading: 'Reading',
  following: 'Following along', thinking: 'Thinking', analyzing: 'Analyzing', discovering: 'Found something',
  highlighting: 'Highlighting', learning: 'Saving to memory', warning: 'Needs attention', interacting: 'Listening'
};
