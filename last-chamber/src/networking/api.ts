import type { Appearance } from '../../shared/characters';
import type { JoinResult, OutcomeView } from '../../shared/protocol';
import type { Seat } from '../../shared/rules';

export const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let r: Response;
  try {
    r = await fetch(API_BASE + path, { ...init, headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers }, signal: AbortSignal.timeout(12_000) });
  } catch {
    throw new ApiError('offline', 'The server cannot be reached. Check your connection and try again.');
  }
  const data = (await r.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!r.ok || !data) throw new ApiError(data?.error ?? 'failed', data?.message ?? 'The server gave no answer. Try again.');
  return data;
}

/** An anonymous key that lives only in this browser and unlocks this player's own match history. */
export function playerKey(): string {
  const k = 'last-chamber.player';
  try {
    let v = localStorage.getItem(k);
    if (!v) localStorage.setItem(k, (v = crypto.randomUUID().replaceAll('-', '')));
    return v;
  } catch {
    return '';
  }
}

export const createRoom = (name: string, appearance: Appearance) =>
  call<JoinResult>('/api/rooms', { method: 'POST', body: JSON.stringify({ name, appearance, playerKey: playerKey() }) });
export const joinRoom = (code: string, name: string, appearance: Appearance) =>
  call<JoinResult>(`/api/rooms/${code}/join`, { method: 'POST', body: JSON.stringify({ name, appearance, playerKey: playerKey() }) });
export const roomStatus = (code: string, token?: string) =>
  call<{ exists: boolean; open: boolean; seat: Seat | null }>(`/api/rooms/${code}`, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);

export interface PastMatch {
  id: string;
  endedAt: number;
  durationMs: number;
  opponent: string;
  won: boolean;
  reason: string;
  rounds: number;
  seat: Seat;
  log: OutcomeView[];
}
export const pastMatches = () => call<{ available: boolean; matches: PastMatch[] }>('/api/history', { headers: { Authorization: `Player ${playerKey()}` } });
