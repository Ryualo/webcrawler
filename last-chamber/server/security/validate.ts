/** Nothing from a client is trusted past this file. */
import { isAppearance } from '../../shared/characters';
import { CHAT_MAX, NAME_MAX, REACTIONS, type ClientMessage, type SignalData } from '../../shared/protocol';

/** Control, bidi-override and zero-width characters are used to spoof names and messages. */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  const s = v.slice(0, max * 4).normalize('NFC').replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim();
  return [...s].slice(0, max).join('');
}

export const cleanName = (v: unknown) => cleanText(v, NAME_MAX) || 'Stranger';

const int = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

function signal(v: unknown): SignalData | null {
  const d = v as Record<string, any> | null;
  if (!d || typeof d !== 'object') return null;
  if (d.reset === true) return { reset: true };
  const gen = int(d.gen) ? d.gen : 0;
  if (d.description) {
    const { type, sdp } = d.description;
    if (!['offer', 'answer', 'pranswer', 'rollback'].includes(type) || !(sdp === undefined || str(sdp, 14_000))) return null;
    // Voice only: this channel is not a tunnel for other media.
    if (sdp && /^m=(?!audio )/m.test(sdp)) return null;
    return { gen, description: { type, sdp } };
  }
  if (d.candidate === null) return { gen, candidate: null };
  const c = d.candidate;
  if (c && typeof c === 'object' && (c.candidate === undefined || str(c.candidate, 600))) {
    return {
      gen,
      candidate: {
        candidate: c.candidate,
        sdpMid: str(c.sdpMid, 32) ? c.sdpMid : null,
        sdpMLineIndex: int(c.sdpMLineIndex) ? c.sdpMLineIndex : null,
        usernameFragment: str(c.usernameFragment, 64) ? c.usernameFragment : null,
      },
    };
  }
  return null;
}

/** Rebuilds the message from known fields only, or returns null. */
export function parseClientMessage(raw: string): ClientMessage | null {
  if (raw.length > 16_384) return null;
  let m: Record<string, any>;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object') return null;
  switch (m.t) {
    case 'ping':
      return num(m.c) ? { t: 'ping', c: m.c } : null;
    case 'ready':
      return typeof m.ready === 'boolean' ? { t: 'ready', ready: m.ready } : null;
    case 'appearance':
      return isAppearance(m.appearance)
        ? { t: 'appearance', appearance: { body: m.appearance.body, outfit: m.appearance.outfit, dye: m.appearance.dye } }
        : null;
    case 'act':
      return (m.action === 'face' || m.action === 'turn') && int(m.turnNo) && str(m.id, 64) ? { t: 'act', action: m.action, turnNo: m.turnNo, id: m.id } : null;
    case 'listen':
      return int(m.turnNo) ? { t: 'listen', turnNo: m.turnNo } : null;
    case 'skip':
    case 'claim':
    case 'leave':
    case 'ice':
      return { t: m.t };
    case 'chat': {
      const text = cleanText(m.text, CHAT_MAX);
      return text ? { t: 'chat', text } : null;
    }
    case 'react':
      return typeof m.reaction === 'string' && Object.hasOwn(REACTIONS, m.reaction) ? { t: 'react', reaction: m.reaction as keyof typeof REACTIONS } : null;
    case 'pose':
      return num(m.yaw) && num(m.pitch)
        ? { t: 'pose', yaw: Math.max(-2.2, Math.min(2.2, m.yaw)), pitch: Math.max(-1.3, Math.min(1.3, m.pitch)) }
        : null;
    case 'voice':
      return ['off', 'muted', 'live'].includes(m.mic) ? { t: 'voice', mic: m.mic, talking: m.talking === true, relay: m.relay === true } : null;
    case 'signal': {
      const data = signal(m.data);
      return data && { t: 'signal', data };
    }
    default:
      return null;
  }
}
