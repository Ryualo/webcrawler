import { audio } from '../audio/engine';
import { settings } from '../settings/settings';
import { useVoice } from './store';

/**
 * Owns the microphone. Nothing here runs until the player presses a voice control, and audio is
 * only ever handed to the peer connection or the relay: it is never recorded.
 */
export class Microphone {
  stream: MediaStream | null = null;
  source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private buf = new Float32Array(1024);
  onTrack: (t: MediaStreamTrack | null) => void = () => {};

  get track() {
    return this.stream?.getAudioTracks()[0] ?? null;
  }

  async open(): Promise<boolean> {
    if (this.track?.readyState === 'live') return true;
    if (!navigator.mediaDevices?.getUserMedia) {
      useVoice.setState({ permission: 'unsupported' });
      return false;
    }
    if (useVoice.getState().permission === 'asking') return false;
    useVoice.setState({ permission: 'asking' });
    const base = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };
    const { micId } = settings();
    try {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: micId ? { ...base, deviceId: { exact: micId } } : base });
      } catch (e) {
        // The saved device may be unplugged; fall back to the default one.
        if (!micId || (e as DOMException).name === 'NotAllowedError') throw e;
        settings().set({ micId: '' });
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: base });
      }
    } catch (e) {
      const name = (e as DOMException).name;
      useVoice.setState({ permission: name === 'NotFoundError' || name === 'NotReadableError' ? 'missing' : 'denied', mic: 'off' });
      return false;
    }
    const track = this.track!;
    track.enabled = false;
    track.onended = () => {
      this.close();
      useVoice.setState({ permission: 'missing', mic: 'off' });
    };
    useVoice.setState({ permission: 'granted', mic: 'muted' });
    void this.listDevices();
    audio.unlock();
    this.source = audio.ctx!.createMediaStreamSource(this.stream);
    this.analyser = new AnalyserNode(audio.ctx!, { fftSize: 1024 });
    this.source.connect(this.analyser);
    this.onTrack(track);
    return true;
  }

  async switchDevice() {
    if (!this.stream) return;
    const live = this.track?.enabled ?? false;
    this.close();
    if ((await this.open()) && this.track) this.track.enabled = live;
  }

  async listDevices() {
    const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    useVoice.setState({ devices: all.filter((d) => d.kind === 'audioinput' && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` })) });
  }

  level(): number {
    if (!this.analyser || !this.track?.enabled) return 0;
    this.analyser.getFloatTimeDomainData(this.buf);
    return rms(this.buf);
  }

  close() {
    this.source?.disconnect();
    if (this.track) this.track.onended = null;
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.stream = null;
    this.source = null;
    this.analyser = null;
    this.onTrack(null);
  }
}

export function rms(b: Float32Array): number {
  let s = 0;
  for (const x of b) s += x * x;
  return Math.sqrt(s / b.length);
}
