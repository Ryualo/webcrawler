/** Spaced repetition: a box system in which misses come back soon and successes later. */
import type { Exercise } from '../player/records'

const MIN = 60_000
const DAY = 86_400_000
export const INTERVALS = [10 * MIN, DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY, 90 * DAY]

export function schedule(e: Exercise, correct: boolean, hintsUsed: number, now: number): Exercise {
  const box = correct ? (hintsUsed ? Math.max(1, e.box) : Math.min(INTERVALS.length - 1, e.box + 1)) : Math.max(0, e.box - 2)
  return {
    ...e, box,
    due: now + (correct ? INTERVALS[box] : INTERVALS[0]),
    attempts: e.attempts + 1,
    solved: e.solved + (correct ? 1 : 0),
    streak: correct ? e.streak + 1 : 0,
    lastResult: correct,
  }
}
/** An exercise counts as mastered after reaching the 16-day interval. */
export const mastered = (e: Exercise) => e.box >= 4
