import { Rng } from '../core/rng';
import type { ObjectKind, WorldObject } from '../core/types';
import type { Memory } from '../director/memory';

export interface Reading { title: string; text: string; image?: string; style: 'note' | 'plain' | 'photo' }

const NOTES = [
  'I counted the steps again.\nThere is one more going up than there is coming down.',
  'Do not mark the walls.\nI marked a wall. Today the mark is on the other side of the river.',
  'M.,\n\nI waited by the water until the light changed. It did not change for a long time.\n\nI am leaving the door as I found it.',
  'Things I am sure of:\n\n1. The tree by the gate is red.\n2. The tree by the gate',
  'If you come back and the bench is gone, sit anyway.',
  'Survey, day 9.\nThe distance between the two bridges is 140 metres.\n\nSurvey, day 10.\nThe distance between the two bridges is 140 metres. There are three bridges.',
  'We agreed to meet where the path divides.\nIt has never divided.',
  'Please stop moving the chairs.\n\n(Below, in the same handwriting:)\nI have not moved the chairs.',
  'It is a good copy.\nWhoever made it did not know what the windows were for.',
  'I asked the clock on the corner and the clock in the hall.\nThen I asked them again.',
  'The building is bigger today. I was polite about it.',
  'To whoever lives upstairs:\n\nThere is no upstairs.',
  'I walked in a straight line for two days and arrived behind myself.',
  'She said the city was finished before anyone thought of living in it.',
  'I used to think it was forgetting us.\nIt is trying to remember.',
  'Leave something here. Come back for it.\nTell me whether it is yours.',
  'The photographs are accurate. That is what is wrong with them.',
  'Today I found my own house. It was very well done.',
  'It only ever changes what I have already looked at.',
  'There were birds in the first version.',
];

/** Notes that quote the player's own journey back at them. */
const PERSONAL: ((m: Memory, r: Rng) => string | null)[] = [
  (m, r) => { const p = m.s.places.filter((q) => !q.interior); if (p.length < 2) return null; const a = r.pick(p), b = r.pick(p); return a.name === b.name ? null : `${a.name} used to be next to ${b.name}.\n\nI am almost certain.`; },
  (m, r) => { const p = m.s.places.filter((q) => q.visits > 1); if (!p.length) return null; const a = r.pick(p); return `You have been to ${a.name} ${a.visits + 1} times.\n\nIt has been there ${a.visits}.`; },
  (m) => (m.s.stats.distance > 900 ? `${Math.round(m.s.stats.distance)} metres.\n\nIt is keeping count as well.` : null),
  (m, r) => { const i = Object.values(m.s.interiors); if (!i.length) return null; const a = r.pick(i); return `Who else has a key to ${a.name}?`; },
  (m) => (m.s.stats.lookBack > 6 ? 'There is nothing behind you.\n\nThere is a little less of it each time you check.' : null),
  (m, r) => { const o = Object.values(m.s.objects).filter((q) => q.touched > 0 && ['bench', 'chair', 'suitcase', 'book'].includes(q.kind)); if (!o.length) return null; return `The ${r.pick(o).kind} you touched has been put back.\n\nNot by me.`; },
];

const BOOKS = [
  ['A Guide to the Lower Districts', 'The index lists a street you have walked down. The page it refers to has been left blank, with a note from the printer apologising.'],
  ['On Load and Bearing', 'A chapter on columns. Someone has underlined a single sentence: “It is enough that the visitor believes the roof is held.”'],
  ['Collected Letters, vol. II', 'Every letter begins the same way. By the last one the handwriting reproduced in the plates is no longer the same person’s.'],
  ['Birds of the Region', 'The plates are magnificent. There is no text.'],
  ['The Gardener’s Year', 'October is described four times. There is no spring.'],
  ['An Unfinished Atlas', 'Each map is of the same place. Laid on top of each other they would not agree on where the water is.'],
];

const DESC: Record<ObjectKind, string[]> = {
  bench: ['You sit for a while. The view has been arranged to be seen from exactly here.', 'The stone is warm, as if someone has only just stood up.', 'A name has been scratched into the underside. Your fingers can make out the first letter. It is not yours.', 'You sit. Nothing happens, very carefully.'],
  chair: ['It has been placed with great care, facing nothing.', 'The seat is worn. The legs have left no marks in the floor.', 'Someone has written a number under the seat: 1. All of them say 1.'],
  clock: ['Both faces have stopped. They stopped at different times.', 'It ticks when you are not touching it.', 'The minute hand moves as you watch. The hour hand has the decency to wait.'],
  sign: ['The arrows point to places whose names have been painted over, and painted over again.', 'ALL DIRECTIONS', 'One arrow is newer than the others. It points back the way you came.'],
  suitcase: ['Folded clothes. A return ticket. The destination is printed where the origin should be.', 'It is empty and very heavy.', 'Inside there is a smaller suitcase of the same kind. You decide not to go on.'],
  shoes: ['Placed side by side, neatly, toes to the wall.', 'They are still tied.', 'About your size.'],
  phone: ['A dial tone. Under it, very faintly, wind.', 'You lift the receiver. Someone on the other end is also waiting for the other person to speak.', 'It rings once after you have hung up.'],
  mirror: ['It shows the place behind you. It takes a moment to do so.', 'The glass is turned very slightly away from where it ought to be.', 'You look tired. You look as though you have been here longer than you have.'],
  orb: ['Cold, and polished far beyond any purpose. The horizon runs all the way round it.', 'In the reflection the sky is a little later than it is.'],
  radio: ['Static, with a shape to it.', 'A voice is reading out distances. After a while you recognise them.', 'It is not plugged in. It is not on. It stops when you touch it.'],
  umbrella: ['Open, and dry on both sides.', 'It has been left here for someone. It has not rained.'],
  reddoor: ['Locked. Through the keyhole: the other side of the door.', 'You knock, feeling foolish. You are relieved for some time afterwards.', 'The handle turns freely. It was never meant to open.'],
  note: [], photo: [], book: [],
};
const MOVED = [
  'You know this one. It was not here.',
  'The same scratch, on the same side. It was somewhere else before.',
  'You remember it exactly. You remember it in another place.',
];
const TITLE: Record<ObjectKind, string> = {
  bench: 'A bench', note: 'A note', photo: 'A photograph', book: 'A book', clock: 'A clock', sign: 'A signpost', suitcase: 'A suitcase', shoes: 'A pair of shoes', chair: 'A chair', phone: 'A telephone', mirror: 'A mirror', orb: 'A sphere', radio: 'A radio', umbrella: 'An umbrella', reddoor: 'A red door',
};
export const VERB: Record<ObjectKind, string> = {
  bench: 'Sit', note: 'Read', photo: 'Look', book: 'Open', clock: 'Listen', sign: 'Read', suitcase: 'Open', shoes: 'Look', chair: 'Look', phone: 'Lift', mirror: 'Look', orb: 'Touch', radio: 'Listen', umbrella: 'Look', reddoor: 'Try the handle',
};
export const titleOf = (k: ObjectKind) => TITLE[k];

/** What an object has to say, given what the player has been through. */
export function read(o: WorldObject, m: Memory, times: number): Reading {
  const r = new Rng(o.seed ^ (times * 7717));
  const title = TITLE[o.kind];
  if (o.origin && r.chance(0.75)) return { title, text: r.pick(MOVED), style: 'plain' };
  switch (o.kind) {
    case 'note': {
      // Later notes know more.
      if (m.now > 240 && r.chance(0.2 + m.s.tension * 0.7)) for (const f of r.shuffle([...PERSONAL])) { const t = f(m, r); if (t) return { title, text: t, style: 'note' }; }
      return { title, text: o.seed === 7 && times === 0 ? 'You are awake. Good.\n\nWalk wherever you like. It will be there when you arrive.' : r.pick(NOTES), style: 'note' };
    }
    case 'photo': {
      const p = m.s.places.filter((q) => q.thumb);
      if (p.length && r.chance(0.85)) {
        const q = r.pick(p);
        return { title, image: q.thumb, style: 'photo', text: r.pick(['It was taken from where you stood.', `On the back, in pencil: “${q.name}, before.”`, 'You were there. You do not remember anyone else being there.', 'On the back: a date some years from now.']) };
      }
      return { title, text: r.pick(['The paper is blank. Not faded. Unused.', 'It has not finished developing. You can see a horizon.']), style: 'photo' };
    }
    case 'book': { const b = r.pick(BOOKS); return { title: b[0], text: b[1], style: 'plain' }; }
    default: return { title, text: r.pick(DESC[o.kind]), style: 'plain' };
  }
}
