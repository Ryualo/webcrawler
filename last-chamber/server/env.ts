import type { Room } from './rooms/room';
import type { Limiter } from './security/limiter';

export interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  LIMITER: DurableObjectNamespace<Limiter>;
  /** Optional. Without it the game works, but past matches are not kept. */
  DB?: D1Database;
  ASSETS?: Fetcher;
  /** Comma separated origins allowed to call the API when the client is hosted elsewhere. */
  ALLOWED_ORIGINS?: string;
  STUN_URLS?: string;
  TURN_URLS?: string;
  /** Static TURN credentials… */
  TURN_USERNAME?: string;
  TURN_CREDENTIAL?: string;
  /** …or a coturn `static-auth-secret` for short-lived ones… */
  TURN_SECRET?: string;
  /** …or a Cloudflare Realtime TURN key. */
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
  /** "off" disables the WebSocket audio relay used when no peer connection can be made. */
  AUDIO_RELAY?: string;
  /** Multiplies HTTP rate limits. Used by the test suite. */
  RATE_SCALE?: string;
  /** Multiplies phase lengths. Used by the test suite. */
  PACE?: string;
}
