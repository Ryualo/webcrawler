import { useSyncExternalStore } from 'react';

export type LayoutKind = 'mobile' | 'tablet' | 'desktop';

export interface Layout {
  kind: LayoutKind;
  landscape: boolean;
  /** Where the main navigation sits. */
  nav: 'bottom' | 'rail' | 'rail-labelled';
  /** Whether panels are sheets from the bottom edge or cards at the side. */
  panels: 'sheet' | 'side';
  /** Whether the plan editor shares the screen with the 3D view. */
  plan: 'split' | 'full';
  touch: boolean;
}

/**
 * Chooses one of three interfaces. A phone on its side is still a phone, however wide it is,
 * and a tablet held upright has room for a rail but not for side panels.
 */
export function layoutFor(width: number, height: number, touch: boolean): Layout {
  const landscape = width > height;
  const phone = width < 700 || (touch && Math.min(width, height) < 500);
  if (phone) return { kind: 'mobile', landscape, nav: landscape && height < 500 ? 'rail' : 'bottom', panels: landscape && height < 500 ? 'side' : 'sheet', plan: 'full', touch };
  if (width < 1100 || (touch && width < 1400)) return { kind: 'tablet', landscape, nav: 'rail', panels: landscape ? 'side' : 'sheet', plan: landscape ? 'split' : 'full', touch };
  return { kind: 'desktop', landscape, nav: 'rail-labelled', panels: 'side', plan: 'split', touch };
}

let current: Layout | null = null;
const read = (): Layout => {
  const next = layoutFor(window.innerWidth, window.innerHeight, matchMedia('(pointer: coarse)').matches);
  if (!current || JSON.stringify(next) !== JSON.stringify(current)) current = next;
  return current;
};
const subscribe = (f: () => void) => {
  window.addEventListener('resize', f);
  window.addEventListener('orientationchange', f);
  return () => {
    window.removeEventListener('resize', f);
    window.removeEventListener('orientationchange', f);
  };
};
export const useLayout = (): Layout => useSyncExternalStore(subscribe, read);
