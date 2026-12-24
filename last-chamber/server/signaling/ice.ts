import type { IceServer } from '../../shared/protocol';
import type { Env } from '../env';

const list = (s?: string) => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const TTL = 6 * 3600;

/** ICE servers for one authenticated player. TURN credentials never appear in the client bundle. */
export async function iceServers(env: Env, player: string): Promise<IceServer[]> {
  const servers: IceServer[] = [{ urls: list(env.STUN_URLS).length ? list(env.STUN_URLS) : ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
  const urls = list(env.TURN_URLS);
  if (urls.length && env.TURN_SECRET) {
    const username = `${Math.floor(Date.now() / 1000) + TTL}:${player}`;
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.TURN_SECRET), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(username)));
    servers.push({ urls, username, credential: btoa(String.fromCharCode(...sig)) });
  } else if (urls.length && env.TURN_USERNAME && env.TURN_CREDENTIAL) {
    servers.push({ urls, username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL });
  }
  if (env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN) {
    try {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: TTL }),
        signal: AbortSignal.timeout(4_000),
      });
      if (r.ok) {
        const body = (await r.json()) as { iceServers: IceServer | IceServer[] };
        for (const s of [body.iceServers].flat()) {
          // Browsers refuse port 53 and stall on it.
          const u = [s.urls].flat().filter((x) => !/:53(\?|$)/.test(x));
          if (u.length) servers.push({ ...s, urls: u });
        }
      } else console.warn('TURN credentials refused', r.status);
    } catch (e) {
      console.warn('TURN credentials unavailable', String(e));
    }
  }
  return servers;
}
