/**
 * Playing strength. Strength is controlled only here, by search budget and by how loosely the
 * engine picks among its own candidates; personality and adaptation never use these knobs.
 * `rating` is Angel's internal scale (docs/CALIBRATION.md): gaps between levels were measured in
 * games between them, the anchor is a convention.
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
  { level: 2, name: 'Beginner', rating: 700, nodes: 410, noise: 134, multipv: 36 },
  { level: 3, name: 'Casual', rating: 900, nodes: 620, noise: 97, multipv: 28 },
  { level: 4, name: 'Improver', rating: 1100, nodes: 1300, noise: 57, multipv: 16 },
  { level: 5, name: 'Club beginner', rating: 1300, nodes: 2900, noise: 31, multipv: 10 },
  { level: 6, name: 'Club player', rating: 1500, nodes: 4700, noise: 23, multipv: 8 },
  { level: 7, name: 'Strong club', rating: 1700, nodes: 10_000, noise: 13, multipv: 6 },
  { level: 8, name: 'Expert', rating: 1900, nodes: 25_000, noise: 7, multipv: 5 },
  { level: 9, name: 'Candidate master', rating: 2100, nodes: 80_000, noise: 0, multipv: 4 },
  { level: 10, name: 'Master', rating: 2250, nodes: 300_000, noise: 0, multipv: 4 },
  { level: 11, name: 'Grandmaster', rating: 2400, nodes: 1_200_000, noise: 0, multipv: 4 },
  { level: 12, name: 'Full strength', rating: 2500, nodes: 0, noise: 0, multipv: 3 },
]
