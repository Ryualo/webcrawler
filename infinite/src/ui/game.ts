import type { Game } from '../game/Game';

let current: Game | null = null;
export const bind = (g: Game | null) => { current = g; };
/** The running game. Only called from handlers, which cannot fire before it exists. */
export const game = () => current!;
