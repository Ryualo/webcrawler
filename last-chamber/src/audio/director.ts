import type { RoomView } from '../../shared/protocol';
import { SLOT, clockTick, soundsInSlot } from '../../shared/timeline';
import { CLOCK_POS, LAMP_POS, VENT_POS, VESSEL_POS, candlePos } from '../environments/layout';
import { atmos, updateAtmosphere } from '../gameplay/atmosphere';
import { needleAngle } from '../gameplay/needle';
import { serverNow } from '../networking/clock';
import { settings } from '../settings/settings';
import { game } from '../stores/game';
import { caption } from '../stores/ui';
import { Ambience } from './ambience';
import { audio } from './engine';
import { synth } from './synth';

const CAPTIONS = {
  drip: 'Water drips', thud: 'Something heavy falls above', groan: 'Metal groans', footsteps: 'Footsteps overhead', scrape: 'Something is dragged',
  whisper: 'Whispering', knock: 'Three knocks at the door', breath: 'A slow breath from the vent',
} as const;
const say = (text: string) => settings().subtitles && caption(text);

/** Listens to the game and turns it into sound. Runs on its own timer so it never waits on rendering. */
class Director {
  private ambience: Ambience | null = null;
  private lastTick = 0;
  private lastSlot = 0;
  private lastLamp = 1;
  private lastNeedle = 0;
  private lastBeat = 0;
  private phaseKey = '';
  private timer = 0;

  start() {
    audio.onReady(() => {
      if (this.timer) return;
      this.ambience = new Ambience(LAMP_POS, VENT_POS);
      const now = serverNow();
      this.lastTick = Math.floor(now / 1_000);
      this.lastSlot = Math.floor(now / SLOT);
      this.timer = window.setInterval(() => this.update(), 50);
    });
  }

  private update() {
    if (!audio.ready) return;
    const now = serverNow();
    const { room } = game();
    // Rendering stops in a hidden tab; the mood must not.
    if (now - atmos.now > 120) updateAtmosphere(now, room);
    const ctxAt = (serverTime: number) => audio.ctx!.currentTime + (serverTime - now) / 1_000;
    const g = room?.game;
    const { lamp, hush, dread, suspense } = atmos;
    const paused = room?.paused ? 0.4 : 1;

    this.ambience!.set({
      air: 0.55 * (0.4 + 0.6 * hush) * paused,
      hum: 0.055 * lamp * (0.35 + 0.65 * hush) * (1 + dread),
      fizz: lamp > 0.05 && lamp < 0.72 ? 0.045 * (0.5 + 0.5 * hush) : 0.0015 * lamp,
      vent: (0.2 + 0.16 * dread) * hush * paused,
      drone: (0.10 + 0.14 * dread) * (0.35 + 0.65 * hush),
      dread: Math.max(0, dread - 0.3) * 0.3 * (0.25 + 0.75 * hush) + suspense * 0.05,
    });

    for (let n = this.lastTick + 1; n * 1_000 <= now + 700; n++) {
      this.lastTick = n;
      const t = clockTick(g?.env ?? null, n);
      if (t && t.at > now - 200) synth.tick(ctxAt(t.at), t.gain * (0.45 + 0.75 * hush) * paused, CLOCK_POS, n % 2 === 0);
    }

    const env = g?.env;
    const slot = Math.floor((now + 300) / SLOT);
    if (slot > this.lastSlot) {
      this.lastSlot = slot;
      if (env && g.phase !== 'over' && g.phase !== 'lobby' && !room?.paused) {
        for (const e of soundsInSlot(env, slot)) {
          synth.distant(e.kind, ctxAt(e.at), e.gain * (0.4 + 0.6 * hush), e.pos);
          setTimeout(() => say(CAPTIONS[e.kind]), Math.max(0, e.at - now));
        }
      }
    }

    if (this.lastLamp > 0.2 && lamp < 0.06) {
      synth.lamp(LAMP_POS, false);
      say('The light goes out');
    } else if (this.lastLamp < 0.2 && lamp >= 0.2) synth.lamp(LAMP_POS, true);
    this.lastLamp = lamp;

    if (room && !room.paused) this.follow(room, now);
  }

  private follow(room: RoomView, now: number) {
    const g = room.game;
    const angle = needleAngle(g, now);
    const teeth = Math.floor(angle / 0.26);
    if (teeth !== this.lastNeedle && (g.phase === 'selection' || g.phase === 'resolving')) synth.ratchet(VESSEL_POS, 1);
    this.lastNeedle = teeth;

    if (g.phase === 'resolving' || (g.phase === 'finale' && now - g.phaseAt > 1_500)) {
      const gap = g.phase === 'finale' ? 1_150 : 1_000 - 380 * atmos.suspense;
      if (now - this.lastBeat > gap) {
        this.lastBeat = now;
        synth.heartbeat(0, g.phase === 'finale' ? 0.7 : 0.35 + 0.6 * atmos.suspense);
      }
    }

    const key = `${g.match}:${g.phase}:${g.turnNo}`;
    if (key === this.phaseKey) return;
    const first = this.phaseKey === '';
    this.phaseKey = key;
    // Joining or refreshing mid-phase should not replay its opening sound.
    if (first && now - g.phaseAt > 800) return;
    switch (g.phase) {
      case 'entering':
        synth.boom();
        for (const s of [0, 1] as const) setTimeout(() => synth.chair([0, 0.4, s ? -1 : 1]), 900 + s * 600);
        say('A heavy door closes');
        break;
      case 'selection':
        synth.swell(3.6, 0.8);
        break;
      case 'round':
        synth.commit(VESSEL_POS);
        break;
      case 'resolving':
        synth.commit(VESSEL_POS);
        synth.swell((g.deadline! - g.phaseAt) / 1_000, 1.1);
        break;
      case 'outcome': {
        const o = g.outcome!;
        if (o.omen === 'marked') {
          synth.marked(VESSEL_POS);
          for (let i = 0; i < o.lost; i++) synth.snuff(candlePos(o.target), 0.12 + i * 0.22);
          say(o.lost > 1 ? `${o.lost} candles go out` : 'A candle goes out');
        } else {
          synth.hollow(VESSEL_POS);
          say('A hollow breath');
        }
        break;
      }
      case 'finale':
        synth.boom();
        say('Everything goes quiet');
        break;
      case 'over':
        synth.boom();
        setTimeout(() => synth.ending(g.winner === game().seat), 1_600);
        break;
    }
  }
}

export const director = new Director();
