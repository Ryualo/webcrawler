import { create } from 'zustand';
import type { MicState } from '../../shared/protocol';

export type Link = 'off' | 'waiting' | 'connecting' | 'direct' | 'turn' | 'relay' | 'failed';
export type Permission = 'unknown' | 'asking' | 'granted' | 'denied' | 'missing' | 'unsupported';

export const useVoice = create<{
  link: Link;
  permission: Permission;
  mic: MicState;
  devices: { id: string; label: string }[];
}>(() => ({ link: 'off', permission: 'unknown', mic: 'off', devices: [] }));

export const LINK_TEXT: Record<Link, string> = {
  off: 'Voice off', waiting: 'Waiting for the other player', connecting: 'Connecting voice', direct: 'Voice connected',
  turn: 'Voice connected (relayed)', relay: 'Voice connected (fallback)', failed: 'Voice unavailable',
};
export const linked = (l: Link) => l === 'direct' || l === 'turn' || l === 'relay';
