import { CODE_ALPHABET, CODE_LENGTH } from '../../shared/protocol';
import { secureInt } from '../game-engine/random';

export function randomToken(bytes = 32): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

export const randomCode = () => Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[secureInt(CODE_ALPHABET.length)]).join('');

/** Only hashes of reconnection tokens and player keys are ever stored. */
export async function sha256(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Length-independent of where two hashes first differ. */
export function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
