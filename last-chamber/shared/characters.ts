/** Everything a player can wear. Ids are validated by the server, so both players always see the same person. */
export const BODIES = [
  { id: 'archivist', label: 'The Archivist' },
  { id: 'nurse', label: 'The Nurse' },
  { id: 'porter', label: 'The Porter' },
  { id: 'translator', label: 'The Translator' },
] as const;

export const OUTFITS = [
  { id: 'knit', label: 'Roll-neck' },
  { id: 'suit', label: 'Worn suit' },
  { id: 'hood', label: 'Hooded coat' },
] as const;

export const DYES = [
  { id: 'ash', label: 'Ash', color: '#4b504e' },
  { id: 'moss', label: 'Moss', color: '#3d4a38' },
  { id: 'ink', label: 'Ink', color: '#27303f' },
  { id: 'rust', label: 'Rust', color: '#5a2f22' },
  { id: 'bone', label: 'Bone', color: '#8d8674' },
] as const;

export type BodyId = (typeof BODIES)[number]['id'];
export type OutfitId = (typeof OUTFITS)[number]['id'];
export type DyeId = (typeof DYES)[number]['id'];

export interface Appearance {
  body: BodyId;
  outfit: OutfitId;
  dye: DyeId;
}

export const DEFAULT_APPEARANCES: [Appearance, Appearance] = [
  { body: 'archivist', outfit: 'suit', dye: 'ash' },
  { body: 'nurse', outfit: 'hood', dye: 'moss' },
];

export function isAppearance(v: unknown): v is Appearance {
  const a = v as Appearance | null;
  return (
    !!a &&
    typeof a === 'object' &&
    BODIES.some((b) => b.id === a.body) &&
    OUTFITS.some((o) => o.id === a.outfit) &&
    DYES.some((d) => d.id === a.dye)
  );
}
