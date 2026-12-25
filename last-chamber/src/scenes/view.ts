import { useEffect } from 'react';
import { create } from 'zustand';
import { useGame } from '../stores/game';

/** Which camera the player is behind. */
export type View = 'menu' | 'lobby' | 'seat';
/** Who the waiting-room camera is looking at. */
export type Focus = 'self' | 'table' | 'peer';

export const useView = create<{ view: View; focus: Focus; veil: boolean; loaded: boolean; /** Pixels hidden by the panel at the left and at the bottom. */ inset: { x: number; y: number } }>(() => ({ view: 'menu', focus: 'self', veil: true, loaded: false, inset: { x: 0, y: 0 } }));

const FADE = 420;

/** Cuts between cameras under black, so the player never flies through a wall. */
export function useViewDirector() {
  const want = useGame((s): View => (!s.room ? 'menu' : s.room.game.phase === 'lobby' ? 'lobby' : 'seat'));
  const loaded = useView((s) => s.loaded);
  useEffect(() => {
    if (!loaded) return;
    if (useView.getState().view === want) {
      const t = setTimeout(() => useView.setState({ veil: false }), 250);
      return () => clearTimeout(t);
    }
    useView.setState({ veil: true });
    const a = setTimeout(() => useView.setState({ view: want }), FADE);
    const b = setTimeout(() => useView.setState({ veil: false }), FADE + 260);
    return () => (clearTimeout(a), clearTimeout(b));
  }, [want, loaded]);
}
