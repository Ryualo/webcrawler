import { audio } from '../audio/engine';
import { useSettings } from '../settings/settings';
import { rms } from './microphone';

/**
 * Places the opponent's voice at their mouth, across the table. HRTF gives direction, an inverse
 * law gives distance, and a short room send glues it to the walls. The direct path always
 * dominates so speech stays clear.
 */
export class SpatialVoice {
  readonly input: GainNode;
  private panner: PannerNode;
  private dry: GainNode;
  private send: GainNode;
  private analyser: AnalyserNode;
  private buf = new Float32Array(1024);
  private unsub: () => void;

  constructor() {
    const ctx = audio.ctx!;
    this.input = new GainNode(ctx);
    this.analyser = new AnalyserNode(ctx, { fftSize: 1024 });
    // Sitting distance is the reference: at the table a voice is at full level.
    this.panner = audio.panner([0, 1.2, 0], { refDistance: 1.4, rolloffFactor: 1 });
    this.dry = new GainNode(ctx, { gain: 0 });
    this.send = new GainNode(ctx, { gain: 0 });
    this.input.connect(this.analyser);
    this.input.connect(this.panner).connect(audio.buses.voice);
    this.input.connect(this.dry).connect(audio.buses.voice);
    this.input.connect(this.send).connect(audio.voiceRoom);
    const apply = () => {
      const { spatial, reverb } = useSettings.getState();
      const t = ctx.currentTime;
      this.dry.gain.setTargetAtTime(spatial ? 0 : 0.8, t, 0.05);
      this.send.gain.setTargetAtTime(reverb ? 0.16 : 0, t, 0.05);
      if (spatial !== this.routed) {
        this.routed = spatial;
        if (spatial) this.input.connect(this.panner);
        else this.input.disconnect(this.panner);
      }
    };
    apply();
    this.unsub = useSettings.subscribe(apply);
  }
  private routed = true;

  move(x: number, y: number, z: number) {
    const t = audio.ctx!.currentTime;
    this.panner.positionX.setTargetAtTime(x, t, 0.05);
    this.panner.positionY.setTargetAtTime(y, t, 0.05);
    this.panner.positionZ.setTargetAtTime(z, t, 0.05);
  }
  level() {
    this.analyser.getFloatTimeDomainData(this.buf);
    return rms(this.buf);
  }
  dispose() {
    this.unsub();
    for (const n of [this.input, this.panner, this.dry, this.send, this.analyser]) n.disconnect();
  }
}
