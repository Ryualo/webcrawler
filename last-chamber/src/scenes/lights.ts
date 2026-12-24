import * as THREE from 'three';

/** Shared between the lights, the baked shell and anything that glows. */
export const lampColor = new THREE.Color('#dfeae2');
/** Lit candles per seat, eased and guttering. */
export const candleLight = { level: [4, 4] as [number, number] };
