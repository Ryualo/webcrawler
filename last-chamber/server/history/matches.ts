import type { OutcomeView } from '../../shared/protocol';
import type { Seat } from '../../shared/rules';

export interface MatchRecord {
  id: string;
  startedAt: number;
  endedAt: number;
  names: [string, string];
  /** Hashes of the players' anonymous browser keys. */
  keys: [string, string];
  winner: Seat;
  reason: string;
  rounds: number;
  log: OutcomeView[];
}

export async function saveMatch(db: D1Database, m: MatchRecord) {
  await db
    .prepare('INSERT OR IGNORE INTO matches (id, started_at, ended_at, p0_name, p1_name, p0_key, p1_key, winner, reason, rounds, log) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .bind(m.id, m.startedAt, m.endedAt, ...m.names, ...m.keys, m.winner, m.reason, m.rounds, JSON.stringify(m.log))
    .run();
}

/** A player's own matches, told from their side. The other player's key is never returned. */
export async function matchesFor(db: D1Database, key: string) {
  const { results } = await db
    .prepare('SELECT id, started_at, ended_at, p0_name, p1_name, p0_key, winner, reason, rounds, log FROM matches WHERE p0_key = ?1 OR p1_key = ?1 ORDER BY ended_at DESC LIMIT 20')
    .bind(key)
    .all<Record<string, any>>();
  return results.map((r) => {
    const me = r.p0_key === key ? 0 : 1;
    return {
      id: r.id, endedAt: r.ended_at, durationMs: r.ended_at - r.started_at, opponent: me === 0 ? r.p1_name : r.p0_name,
      won: r.winner === me, reason: r.reason, rounds: r.rounds, seat: me, log: JSON.parse(r.log) as OutcomeView[],
    };
  });
}
