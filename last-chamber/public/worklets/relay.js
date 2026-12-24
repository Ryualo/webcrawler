/**
 * Audio worklets for the WebSocket voice fallback.
 * Capture: mic at the context rate -> 16 kHz frames of 640 samples (40 ms).
 * Playback: a small jitter buffer that re-primes after an underrun instead of stuttering.
 */
const RATE = 16000;
const FRAME = 640;

class RelayCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / RATE;
    this.acc = 0;
    this.n = 0;
    this.pos = 0;
    this.frame = new Float32Array(FRAME);
    this.fill = 0;
    this.on = false;
    this.port.onmessage = (e) => {
      this.on = e.data;
      if (!this.on) this.fill = 0;
    };
  }
  process(inputs) {
    const x = inputs[0][0];
    if (!x || !this.on) return true;
    for (let i = 0; i < x.length; i++) {
      this.acc += x[i];
      this.n++;
      this.pos++;
      if (this.pos >= this.step) {
        this.pos -= this.step;
        this.frame[this.fill++] = this.acc / this.n;
        this.acc = 0;
        this.n = 0;
        if (this.fill === FRAME) {
          this.port.postMessage(this.frame);
          this.fill = 0;
        }
      }
    }
    return true;
  }
}

class RelayPlayback extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(RATE);
    this.r = 0;
    this.w = 0;
    this.primed = false;
    this.frac = 0;
    this.gain = 0;
    this.port.onmessage = (e) => {
      for (const s of e.data) this.buf[this.w++ % this.buf.length] = s;
      // Fell too far behind: skip ahead rather than let the delay grow.
      if (this.w - this.r > RATE * 0.36) this.r = this.w - RATE * 0.14;
      if (!this.primed && this.w - this.r > RATE * 0.11) this.primed = true;
    };
  }
  process(_, outputs) {
    const out = outputs[0][0];
    const step = RATE / sampleRate;
    for (let i = 0; i < out.length; i++) {
      const ready = this.primed && this.w - this.r > 2;
      if (!ready) this.primed = false;
      this.gain += ((ready ? 1 : 0) - this.gain) * 0.004;
      const i0 = Math.floor(this.r);
      const a = this.buf[i0 % this.buf.length];
      const b = this.buf[(i0 + 1) % this.buf.length];
      out[i] = (a + (b - a) * (this.r - i0)) * this.gain;
      if (ready) this.r += step;
    }
    return true;
  }
}

registerProcessor('relay-capture', RelayCapture);
registerProcessor('relay-playback', RelayPlayback);
