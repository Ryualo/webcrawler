import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env';
import { Bucket } from './bucket';

/** One instance per client address. Keeps room codes from being guessed or rooms mass-created. */
export class Limiter extends DurableObject<Env> {
  private buckets = new Map<string, Bucket>();
  hit(kind: 'create' | 'join' | 'read'): boolean {
    const scale = Number(this.env.RATE_SCALE ?? 1) || 1;
    const [burst, perSecond] = { create: [6, 0.1], join: [12, 0.2], read: [40, 2] }[kind];
    let b = this.buckets.get(kind);
    if (!b) this.buckets.set(kind, (b = new Bucket(burst * scale, perSecond * scale, Date.now())));
    return b.take(Date.now());
  }
}
