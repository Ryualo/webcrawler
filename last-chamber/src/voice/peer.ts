import type { IceServer, SignalData } from '../../shared/protocol';
import type { Seat } from '../../shared/rules';

export type PeerState = 'connecting' | 'direct' | 'turn' | 'failed';

/**
 * The WebRTC side of voice. Seat 0 always makes the offer, so there is never glare to resolve;
 * seat 1 asks for a new offer by sending `reset`. A player refreshing also triggers `reset`,
 * from the server.
 */
export class Peer {
  private pc: RTCPeerConnection | null = null;
  private sender: RTCRtpSender | null = null;
  private track: MediaStreamTrack | null = null;
  private pending: RTCIceCandidateInit[] = [];
  private watchdog = 0;
  private failures = 0;
  /** Identifies the offer this connection belongs to. */
  private gen = 0;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly seat: Seat,
    private readonly servers: IceServer[],
    private readonly send: (d: SignalData) => void,
    private readonly onStream: (s: MediaStream) => void,
    private readonly onState: (s: PeerState) => void,
  ) {}

  start() {
    this.build();
    if (this.seat === 0) this.offer();
    else this.send({ reset: true });
  }

  setTrack(t: MediaStreamTrack | null) {
    this.track = t;
    void this.sender?.replaceTrack(t).catch(() => {});
  }

  /** Signals are handled strictly in order. */
  signal(d: SignalData) {
    this.chain = this.chain.then(() => this.handle(d)).catch((e) => console.warn('voice signaling', e));
  }

  close() {
    clearTimeout(this.watchdog);
    if (this.pc) {
      this.pc.onicecandidate = this.pc.ontrack = this.pc.onconnectionstatechange = null;
      this.pc.close();
    }
    this.pc = null;
    this.sender = null;
    this.pending = [];
  }

  private build() {
    this.close();
    const pc = (this.pc = new RTCPeerConnection({ iceServers: this.servers, bundlePolicy: 'max-bundle' }));
    pc.onicecandidate = (e) => this.send({ gen: this.gen, candidate: e.candidate ? e.candidate.toJSON() : null });
    pc.ontrack = (e) => this.onStream(e.streams[0] ?? new MediaStream([e.track]));
    pc.onconnectionstatechange = () => void this.changed(pc);
    if (this.seat === 0) {
      this.gen = 1 + Math.floor(Math.random() * 2 ** 31);
      const t = pc.addTransceiver('audio', { direction: 'sendrecv' });
      this.sender = t.sender;
      if (this.track) void this.sender.replaceTrack(this.track);
    }
    this.onState('connecting');
    this.watch(12_000);
  }

  private watch(ms: number) {
    clearTimeout(this.watchdog);
    this.watchdog = window.setTimeout(() => {
      if (this.pc?.connectionState !== 'connected') this.recover();
    }, ms);
  }

  /** Report the failure (the relay takes over) and keep trying in the background, less and less often. */
  private recover() {
    this.failures++;
    this.onState('failed');
    if (this.seat === 0) {
      this.build();
      this.offer();
    } else this.send({ reset: true });
    this.watch(Math.min(90_000, 12_000 * 1.6 ** this.failures));
  }

  private async changed(pc: RTCPeerConnection) {
    if (pc !== this.pc) return;
    if (pc.connectionState === 'connected') {
      this.failures = 0;
      clearTimeout(this.watchdog);
      this.onState((await usesTurn(pc)) ? 'turn' : 'direct');
    } else if (pc.connectionState === 'disconnected') {
      // Often heals by itself; give it a moment before restarting ICE.
      this.watch(4_000);
      if (this.seat === 0) setTimeout(() => pc === this.pc && pc.connectionState === 'disconnected' && this.offer(true), 1_500);
    } else if (pc.connectionState === 'failed') this.recover();
  }

  private offer(iceRestart = false) {
    const pc = this.pc!;
    this.chain = this.chain
      .then(async () => {
        if (pc !== this.pc) return;
        await pc.setLocalDescription(await pc.createOffer({ iceRestart }));
        this.send({ gen: this.gen, description: { type: 'offer', sdp: pc.localDescription!.sdp } });
      })
      .catch((e) => console.warn('voice offer', e));
  }

  private async handle(d: SignalData) {
    if ('reset' in d) {
      this.build();
      if (this.seat === 0) this.offer();
      return;
    }
    if ('description' in d && d.description.type === 'offer' && this.seat === 1 && d.gen !== this.gen) {
      // A new connection on their side needs a new one here.
      if (this.pc?.remoteDescription) this.build();
      this.gen = d.gen;
    }
    const pc = this.pc;
    if (!pc || d.gen !== this.gen) return;
    if ('description' in d) {
      if (d.description.type === 'answer' && pc.signalingState !== 'have-local-offer') return;
      await pc.setRemoteDescription(d.description as RTCSessionDescriptionInit);
      if (d.description.type === 'offer') {
        const t = pc.getTransceivers()[0];
        t.direction = 'sendrecv';
        this.sender = t.sender;
        await this.sender.replaceTrack(this.track);
        await pc.setLocalDescription();
        this.send({ gen: this.gen, description: { type: 'answer', sdp: pc.localDescription!.sdp } });
      }
      for (const c of this.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    } else if (d.candidate) {
      if (pc.remoteDescription) await pc.addIceCandidate(d.candidate as RTCIceCandidateInit).catch(() => {});
      else this.pending.push(d.candidate as RTCIceCandidateInit);
    }
  }
}

async function usesTurn(pc: RTCPeerConnection): Promise<boolean> {
  try {
    const stats = await pc.getStats();
    let pair: { localCandidateId?: string; remoteCandidateId?: string } | undefined;
    stats.forEach((s) => {
      if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
      else if (!pair && s.type === 'candidate-pair' && s.state === 'succeeded' && s.nominated) pair = s;
    });
    return [pair?.localCandidateId, pair?.remoteCandidateId].some((id) => id && stats.get(id)?.candidateType === 'relay');
  } catch {
    return false;
  }
}
