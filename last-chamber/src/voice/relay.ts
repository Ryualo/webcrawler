import { audio } from '../audio/engine';
import { RELAY_MAX_BYTES } from '../../shared/protocol';
import { decodeMuLaw, encodeMuLaw } from './mulaw';

let loaded: Promise<void> | null = null;
const load = () => (loaded ??= audio.ctx!.audioWorklet.addModule('/worklets/relay.js'));

/** Voice over the game's own WebSocket, used only while no peer connection can be made. */
export class Relay {
  private capture: AudioWorkletNode | null = null;
  private playback: AudioWorkletNode | null = null;
  private seq = 0;
  private lastSeq = -1;
  private wanted = false;
  /** Frames received since the page opened. Exposed for the connection indicator and tests. */
  received = 0;

  constructor(private readonly sendFrame: (b: ArrayBuffer) => void) {}

  async transmit(source: MediaStreamAudioSourceNode | null, on: boolean) {
    this.wanted = on;
    if (!on || !source) {
      this.capture?.port.postMessage(false);
      return;
    }
    await load();
    if (this.capture?.context !== audio.ctx) this.capture = null;
    if (!this.capture) {
      this.capture = new AudioWorkletNode(audio.ctx!, 'relay-capture', { numberOfOutputs: 0 });
      this.capture.port.onmessage = (e: MessageEvent<Float32Array>) => {
        if (!this.wanted) return;
        const body = encodeMuLaw(e.data);
        const out = new Uint8Array(2 + body.length);
        new DataView(out.buffer).setUint16(0, this.seq++ & 0xffff);
        out.set(body, 2);
        this.sendFrame(out.buffer);
      };
    }
    source.connect(this.capture);
    this.capture.port.postMessage(this.wanted);
  }

  async receive(data: ArrayBuffer, into: GainNode | null) {
    if (!into || data.byteLength < 4 || data.byteLength > RELAY_MAX_BYTES) return;
    await load();
    if (!this.playback) {
      this.playback = new AudioWorkletNode(audio.ctx!, 'relay-playback', { numberOfInputs: 0, outputChannelCount: [1] });
      this.playback.connect(into);
    }
    const seq = new DataView(data).getUint16(0);
    // Drop duplicates and stragglers; TCP keeps order, but a reconnect can overlap.
    if (this.lastSeq >= 0 && ((seq - this.lastSeq) & 0xffff) > 0x8000) return;
    this.lastSeq = seq;
    this.received++;
    this.playback.port.postMessage(decodeMuLaw(new Uint8Array(data, 2)));
  }

  resetPeer() {
    this.lastSeq = -1;
  }

  close() {
    this.capture?.disconnect();
    this.playback?.disconnect();
    this.capture = this.playback = null;
    this.wanted = false;
  }
}
