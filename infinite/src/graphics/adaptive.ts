import { PRESET_ORDER, PresetName } from './presets';

export interface AdaptiveOutput {
  scale: number;
  /** Set when a whole preset should change. */
  preset?: PresetName;
}

/**
 * Watches real frame times. Resolution reacts within a second or two; whole presets change only when
 * resolution alone has not been enough, and a preset that has failed once is never tried again.
 */
export class AdaptiveQuality {
  private times: number[] = [];
  private scale = 1;
  private slowFor = 0;
  private fastFor = 0;
  private cooldown = 3;
  private failed = new Set<PresetName>();
  /** Frame budget in ms. */
  target = 1000 / 60;
  floor = 1000 / 30;
  minScale = 0.55;

  reset() {
    this.times = [];
    this.scale = 1;
    this.slowFor = this.fastFor = 0;
    this.cooldown = 4;
  }
  get currentScale() { return this.scale; }

  /** Median is robust against the odd hitch from streaming. */
  get median() {
    if (!this.times.length) return 0;
    const s = [...this.times].sort((a, b) => a - b);
    return s[s.length >> 1];
  }

  frame(ms: number, preset: PresetName, auto: boolean, adaptiveRes: boolean): AdaptiveOutput | null {
    if (ms > 1000) return null; // tab was hidden
    this.times.push(ms);
    if (this.times.length > 50) this.times.shift();
    this.cooldown -= ms / 1000;
    if (this.cooldown > 0 || this.times.length < 20) return null;
    const m = this.median;
    this.cooldown = 0.5;

    const slow = m > this.target * 1.28;
    // Vsync hides headroom, so anything at the target counts as fast.
    const fast = m < this.target * 1.08;
    this.slowFor = slow ? this.slowFor + 0.5 : 0;
    this.fastFor = fast ? this.fastFor + 0.5 : 0;

    if (slow && adaptiveRes && this.scale > this.minScale) {
      const ideal = this.scale * Math.sqrt((this.target * 1.1) / m);
      this.scale = Math.max(this.minScale, Math.min(this.scale - 0.05, Math.max(ideal, this.scale - 0.18)));
      this.times = [];
      this.cooldown = 1;
      return { scale: this.scale };
    }
    const i = PRESET_ORDER.indexOf(preset);
    if (auto && m > this.floor * 1.05 && this.slowFor >= 3 && i > 0) {
      this.failed.add(preset);
      this.reset();
      return { scale: 1, preset: PRESET_ORDER[i - 1] };
    }
    if (this.fastFor >= 4 && adaptiveRes && this.scale < 1) {
      this.scale = Math.min(1, this.scale + 0.06);
      this.fastFor = 0;
      return { scale: this.scale };
    }
    if (auto && this.fastFor >= 25 && this.scale >= 1 && i < PRESET_ORDER.length - 1 && !this.failed.has(PRESET_ORDER[i + 1])) {
      this.reset();
      return { scale: 1, preset: PRESET_ORDER[i + 1] };
    }
    return null;
  }
}
