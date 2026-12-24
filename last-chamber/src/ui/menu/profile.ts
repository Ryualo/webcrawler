import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { type Appearance, BODIES, DYES, OUTFITS, isAppearance } from '../../../shared/characters';

const pick = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];
const random = (): Appearance => ({ body: pick(BODIES).id, outfit: pick(OUTFITS).id, dye: pick(DYES).id });

/** What you called yourself and wore last time. */
export const useProfile = create<{ name: string; appearance: Appearance }>()(
  persist(() => ({ name: '', appearance: random() }), {
    name: 'last-chamber.profile',
    merge: (saved, now) => {
      const s = saved as Partial<typeof now> | undefined;
      return { name: typeof s?.name === 'string' ? s.name.slice(0, 16) : '', appearance: isAppearance(s?.appearance) ? s.appearance : now.appearance };
    },
  }),
);
