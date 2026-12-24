import { Rng } from '../../core/rng';

const HUE = ['Vermilion', 'Pale', 'Carmine', 'Ashen', 'Amber', 'Slate', 'Ivory', 'Rust', 'Cobalt', 'Umber'];
const FEEL = ['Patient', 'Second', 'Returning', 'Unfinished', 'Listening', 'Borrowed', 'Former', 'Leaning', 'Quiet', 'Other', 'Remembered', 'Interrupted', 'Long', 'Seventh', 'Faithful', 'Absent'];
const PROPER = ['Meridian', 'Halden', 'Orrery', 'Lisbeth', 'Vantaa', 'Corvane', 'Ilse', 'Tessel', 'Marrow', 'Ostend', 'Aldous', 'Penrose', 'Nadir', 'Solace', 'Wren', 'Kestrel'];

const NOUN: Record<string, string[]> = {
  slab: ['House', 'Court', 'Terrace', 'Building'],
  tower: ['Tower', 'Point', 'Heights'],
  public: ['Institute', 'Rooms', 'Hall', 'Foundation'],
  library: ['Library', 'Reading Rooms', 'Archive'],
  museum: ['Museum', 'Gallery', 'Collection'],
  hotel: ['Hotel', 'Grand Hotel', 'Residence'],
  hall: ['Hall', 'Works', 'Turbine House'],
  cistern: ['Cistern', 'Baths', 'Reservoir'],
  conservatory: ['Conservatory', 'Winter Garden', 'Glasshouse'],
  stairwell: ['Stair', 'Ascent', 'Shaft'],
  park: ['Park', 'Green', 'Commons'],
  plaza: ['Square', 'Plaza', 'Forum'],
  pool: ['Pool', 'Mirror', 'Basin', 'Water'],
  allee: ['Walk', 'Avenue', 'Promenade'],
  moongate: ['Gate', 'Threshold', 'Aperture'],
  pergola: ['Pergola', 'Arcade', 'Shade'],
  court: ['Court', 'Yard', 'Enclosure'],
  grove: ['Grove', 'Copse', 'Stand'],
  arch: ['Arch', 'Portal', 'Span'],
  wall: ['Wall', 'Screen', 'Interval'],
  hub: ['Crossing', 'Platform', 'Station', 'Junction'],
  suspended: ['Suspension', 'Mass', 'Held Room'],
  ziggurat: ['Terraces', 'Steps', 'Mound'],
  colonnade: ['Colonnade', 'Hypostyle', 'Columns'],
  stairs: ['Stair', 'Ascent', 'Flight'],
  blades: ['Blades', 'Pages', 'Partitions'],
  amphi: ['Theatre', 'Bowl', 'Audience'],
  tree: ['Tree', 'Shade', 'Marker'],
  stones: ['Stones', 'Circle', 'Assembly'],
  lamps: ['Row', 'Procession', 'Lamps'],
  house: ['House', 'Lodge', 'Farm'],
  watertower: ['Tower', 'Tank'],
  chairs: ['Meeting', 'Audience', 'Vigil'],
  door: ['Door', 'Entrance'],
  mega: ['Monument', 'Colossus', 'Figure', 'Landmark'],
  garden: ['Gardens', 'Grounds', 'Orchards'],
  architecture: ['Structures', 'Precinct', 'Works'],
  flooded: ['Waters', 'Quarter', 'Canals'],
  fields: ['Fields', 'Expanse', 'Commons'],
  city: ['District', 'Quarter', 'Estate'],
};

export function placeName(seed: number, noun: string): string {
  const rng = new Rng(seed ^ 0x5bd1e995);
  const n = rng.pick(NOUN[noun] ?? ['Place']);
  const r = rng.next();
  if (r < 0.34) return `The ${rng.pick(FEEL)} ${n}`;
  if (r < 0.6) return `The ${rng.pick(HUE)} ${n}`;
  if (r < 0.88) return `${rng.pick(PROPER)} ${n}`;
  return `${n} No. ${rng.int(2, 88)}`;
}
