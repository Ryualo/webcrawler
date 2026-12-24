import raw from '../../shared/room-layout.json';
import type { Seat } from '../../shared/rules';

export const L = raw;
/** World rotation about Y of each seat's camera (three cameras look down -z). */
export const seatYaw = (s: Seat) => (s === 0 ? 0 : Math.PI);
/** +1 when the seat is on the +z side. */
export const side = (s: Seat) => (s === 0 ? 1 : -1);
export const LAMP_POS = [0, raw.lamp.y, 0] as const;
export const VENT_POS = [raw.vent.x, raw.vent.y, raw.vent.z - raw.vent.l / 2] as const;
export const CLOCK_POS = [raw.clock.x + 0.06, raw.clock.y, raw.clock.z] as const;
export const VESSEL_POS = [0, raw.table.top + 0.09, 0] as const;
/** Centre of a player's candles: at their left hand. */
export const candlePos = (s: Seat) => [-side(s) * raw.candles.x, raw.table.top, side(s) * raw.candles.z] as const;
export const tokenPos = (s: Seat) => [side(s) * 0.27, raw.table.top, side(s) * 0.4] as const;
