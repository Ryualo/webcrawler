import type { SignalData } from '../../shared/protocol';
import { audio } from '../audio/engine';
import { connection } from '../networking/connection';
import { settings, useSettings } from '../settings/settings';
import { game, useGame } from '../stores/game';
import { live } from '../stores/live';
import { toast } from '../stores/ui';
import { Microphone } from './microphone';
import { Peer, type PeerState } from './peer';
import { Relay } from './relay';
import { SpatialVoice } from './spatial';
import { linked, useVoice } from './store';

const TALK = 0.012;

/**
 * Ties voice together: what the player wants (push-to-talk, open mic, mute), what the network
 * allows (peer connection or relay), and what the other side should be told.
 */
class VoiceController {
  readonly mic = new Microphone();
  private peer: Peer | null = null;
  private relay = new Relay((b) => connection.sendBinary(b));
  private relayAvailable = false;
  private spatial: SpatialVoice | null = null;
  private remote: { el: HTMLAudioElement; node: MediaStreamAudioSourceNode } | null = null;
  private early: SignalData[] = [];
  private held = false;
  /** Open microphone was switched on by hand in this session. Never restored from storage. */
  private armed = false;
  private releaseTimer = 0;
  private lastSent = '';
  private lastTalk = 0;

  init() {
    connection.on('open', () => this.begin());
    connection.on('end', () => this.end());
    connection.on('ice', (m) => {
      this.relayAvailable = m.relayAvailable;
      this.peer?.close();
      if (!settings().voiceEnabled || typeof RTCPeerConnection === 'undefined') return this.setState('failed');
      this.peer = new Peer(game().seat, m.servers, (d) => connection.send({ t: 'signal', data: d }), (s) => this.attach(s), (s) => this.setState(s));
      this.peer.setTrack(this.mic.track);
      const waiting = this.early.splice(0);
      this.peer.start();
      for (const d of waiting) this.peer.signal(d);
    });
    connection.on('signal', (d) => {
      if ('reset' in d) {
        this.relay.resetPeer();
        this.lastSent = '';
      }
      if (this.peer) this.peer.signal(d);
      else if (settings().voiceEnabled) this.early.push(d);
    });
    connection.on('audio', (d) => {
      if (!settings().voiceEnabled || !audio.ctx) return;
      this.ensureSpatial();
      void this.relay.receive(d, this.spatial!.input);
    });
    this.mic.onTrack = (t) => this.peer?.setTrack(t);
    setInterval(() => this.meter(), 60);
    let prev = useSettings.getState();
    useSettings.subscribe((s) => {
      if (s.voiceEnabled !== prev.voiceEnabled) s.voiceEnabled ? game().connection === 'open' && this.begin() : this.end();
      if (s.micId !== prev.micId) void this.mic.switchDevice().then(() => this.apply());
      if (s.voiceMode !== prev.voiceMode) {
        this.armed = false;
        this.held = false;
        this.apply();
      }
      prev = s;
    });
    navigator.mediaDevices?.addEventListener?.('devicechange', () => this.mic.stream && void this.mic.listDevices());
    useGame.subscribe((s, p) => {
      const there = (x: typeof s) => !!x.room?.players[x.seat === 0 ? 1 : 0]?.connected;
      if (there(s) !== there(p)) this.refreshLink();
    });
  }

  // ---- controls -------------------------------------------------------------------------

  async press() {
    if (!settings().voiceEnabled || settings().voiceMode !== 'ptt' || this.held) return;
    this.held = true;
    clearTimeout(this.releaseTimer);
    if (!this.mic.track) {
      const ok = await this.mic.open();
      if (!ok) this.held = false;
      if (!ok) return this.explain();
    }
    this.apply();
  }
  release() {
    if (!this.held) return;
    this.held = false;
    // A short tail, so the last syllable is not cut off.
    clearTimeout(this.releaseTimer);
    this.releaseTimer = window.setTimeout(() => this.apply(), 140);
  }
  /** Open-microphone mode: the explicit on/off. */
  async toggleOpen() {
    if (this.armed) this.armed = false;
    else if (await this.mic.open()) this.armed = true;
    else return this.explain();
    this.apply();
  }
  /** Ask for the microphone ahead of time, from a button. */
  async prepare() {
    audio.unlock();
    if (!(await this.mic.open())) this.explain();
    this.apply();
  }

  private explain() {
    const p = useVoice.getState().permission;
    toast(
      { denied: 'Microphone blocked. Allow it in your browser’s site settings, then try again.', missing: 'No working microphone was found.', unsupported: 'This browser cannot use a microphone here. Voice needs HTTPS.' }[p as 'denied'] ?? 'The microphone did not open.',
    );
  }

  get transmitting() {
    const s = settings();
    return s.voiceEnabled && !!this.mic.track && (s.voiceMode === 'ptt' ? this.held : this.armed);
  }

  private apply() {
    const on = this.transmitting;
    if (this.mic.track) this.mic.track.enabled = on;
    useVoice.setState({ mic: !this.mic.track ? 'off' : on ? 'live' : 'muted' });
    void this.relay.transmit(this.mic.source, on && useVoice.getState().link === 'relay');
    this.report();
  }

  // ---- link -----------------------------------------------------------------------------

  private begin() {
    this.lastSent = '';
    if (!settings().voiceEnabled) return;
    this.setState('connecting');
    connection.send({ t: 'ice' });
    this.apply();
  }
  private end() {
    this.peer?.close();
    this.peer = null;
    this.early = [];
    this.detach();
    this.relay.close();
    this.mic.close();
    this.armed = this.held = false;
    useVoice.setState({ link: 'off', mic: 'off' });
    live.peerVoice = live.myVoice = 0;
  }

  private raw: PeerState = 'connecting';
  private setState(s: PeerState) {
    this.raw = s;
    this.refreshLink();
  }
  private refreshLink() {
    const g = game();
    if (g.connection === 'idle' || !settings().voiceEnabled) return;
    const there = g.room?.players[g.seat === 0 ? 1 : 0]?.connected;
    const s = this.raw;
    const prev = useVoice.getState().link;
    // While a retry is under way after a failure, the relay keeps carrying the call.
    const link = !there ? 'waiting' : s === 'failed' || (s === 'connecting' && prev === 'relay') ? (this.relayAvailable ? 'relay' : 'failed') : s;
    if (link !== prev) {
      useVoice.setState({ link });
      this.apply();
    }
  }

  private ensureSpatial() {
    audio.unlock();
    this.spatial ??= new SpatialVoice();
  }

  private attach(stream: MediaStream) {
    audio.onReady(() => {
      this.detach();
      this.ensureSpatial();
      // Chrome only pulls a remote stream into Web Audio if an element is also playing it.
      const el = new Audio();
      el.srcObject = stream;
      el.muted = true;
      void el.play().catch(() => {});
      const node = audio.ctx!.createMediaStreamSource(stream);
      node.connect(this.spatial!.input);
      this.remote = { el, node };
    });
  }
  private detach() {
    if (!this.remote) return;
    this.remote.node.disconnect();
    this.remote.el.srcObject = null;
    this.remote = null;
  }

  /** Called by the scene with the opponent's mouth position. */
  place(x: number, y: number, z: number) {
    this.spatial?.move(x, y, z);
  }

  // ---- meters ---------------------------------------------------------------------------

  private meter() {
    const now = performance.now();
    live.myVoice = this.mic.level();
    live.peerVoice = this.spatial?.level() ?? 0;
    if (live.myVoice > TALK) this.lastTalk = now;
    this.report();
  }
  private report() {
    const talking = this.transmitting && performance.now() - this.lastTalk < 350;
    const { mic, link } = useVoice.getState();
    const key = `${mic}${talking}${link === 'relay'}`;
    if (key === this.lastSent || game().connection !== 'open') return;
    this.lastSent = key;
    connection.send({ t: 'voice', mic, talking, relay: link === 'relay' });
  }

  /** Used by the browser tests to check real audio, not UI state. */
  debug() {
    return { link: useVoice.getState().link, linked: linked(useVoice.getState().link), mic: useVoice.getState().mic, mine: live.myVoice, peer: live.peerVoice, relayFrames: this.relay.received };
  }
}

export const voice = new VoiceController();
