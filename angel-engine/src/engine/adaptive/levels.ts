/**
 * Playing strength. Strength is controlled only here, by search budget and by how loosely the
 * engine picks among its own candidates; personality and adaptation never use these knobs.
 * `rating` is Angel's internal scale: games between neighbours showed evenly spaced levels, and
 * the anchor and step of 200 are a convention (docs/CALIBRATION.md).
 */
export interface Level {
  level: number
  name: string
  rating: number
  nodes: number
  /** Spread, in centipawns, of the noise added to candidate scores. 0 plays the best move. */
  noise: number
  multipv: number
}
export const LEVELS: Level[] = [
  { level: 1, name: 'Novice', rating: 500, nodes: 300, noise: 170, multipv: 40 },
  { level: 2, name: 'Beginner', rating: 700, nodes: 500, noise: 114, multipv: 32 },
  { level: 3, name: 'Casual', rating: 900, nodes: 1000, noise: 69, multipv: 20 },
  { level: 4, name: 'Improver', rating: 1100, nodes: 2200, noise: 39, multipv: 12 },
  { level: 5, name: 'Club beginner', rating: 1300, nodes: 4300, noise: 24, multipv: 9 },
  { level: 6, name: 'Club player', rating: 1500, nodes: 6500, noise: 19, multipv: 7 },
  { level: 7, name: 'Strong club', rating: 1700, nodes: 10_000, noise: 13, multipv: 6 },
  { level: 8, name: 'Expert', rating: 1900, nodes: 10_000, noise: 0, multipv: 5 },
  { level: 9, name: 'Tough', rating: 2100, nodes: 35_000, noise: 0, multipv: 4 },
  { level: 10, name: 'Severe', rating: 2300, nodes: 120_000, noise: 0, multipv: 4 },
  { level: 11, name: 'Extreme', rating: 2500, nodes: 450_000, noise: 0, multipv: 4 },
  { level: 12, name: 'Full strength', rating: 2600, nodes: 0, noise: 0, multipv: 3 },
]
