import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useQuality } from '../hooks/useQuality';
import { atmos } from '../gameplay/atmosphere';
import { candleLight, lampColor } from '../scenes/lights';
import lightmap from './lightmap.json';
import { L } from './layout';
import { useTex } from './textures';

/**
 * Floor, walls, ceiling and beams. All of their light comes from one baked atlas: the lamp in
 * red, the candles in green, grime in blue. Flicker is therefore a uniform, soft shadows are
 * free, and the room looks the same on a phone as on a desktop.
 */
const vertex = /* glsl */ `
attribute vec3 aU;
attribute vec2 aLight;
varying vec2 vUv; varying vec2 vLight; varying vec3 vPos; varying vec3 vN; varying vec3 vU;
void main() {
  vUv = uv; vLight = aLight; vPos = position; vN = normal; vU = aU;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;
const fragment = /* glsl */ `
uniform sampler2D tAlbedo; uniform sampler2D tNormal; uniform sampler2D tLight;
uniform vec3 uLampColor; uniform vec3 uCandleColor; uniform vec3 uTint; uniform vec3 uLamp;
uniform float uLampLevel; uniform float uCandle; uniform float uWet; uniform float uContrast;
varying vec2 vUv; varying vec2 vLight; varying vec3 vPos; varying vec3 vN; varying vec3 vU;
#include <common>
#include <dithering_pars_fragment>
void main() {
  vec3 bake = texture2D(tLight, vLight).rgb;
  vec2 light = bake.rg * bake.rg;
  float grime = bake.b;
  float a = texture2D(tAlbedo, vUv).r;
  // A second, larger, rotated read hides the tiling.
  float macro = texture2D(tAlbedo, mat2(0.29, 0.13, -0.13, 0.29) * vUv + 0.37).r;
  a *= 0.55 + 0.9 * macro;
  vec3 albedo = uTint * pow(a, uContrast) * grime * mix(vec3(1.0, 0.93, 0.80), vec3(1.0), grime);
  vec3 n = vN;
  float lampBump = 1.0, candleBump = 1.0, spec = 0.0;
  vec3 toLamp = uLamp - vPos;
  toLamp.z = max(abs(toLamp.z) - 0.55, 0.0) * sign(toLamp.z); // nearest point on the tube
  vec3 l = normalize(toLamp);
  #ifdef USE_BUMP
    vec3 t = texture2D(tNormal, vUv).xyz * 2.0 - 1.0;
    vec3 v = cross(vN, vU);
    n = normalize(vU * t.x * 1.25 + v * t.y * 1.25 + vN * t.z);
    lampBump = clamp(0.35 + 0.65 * max(dot(n, l), 0.0) / max(dot(vN, l), 0.09), 0.0, 1.9);
    vec3 c = normalize(vec3(0.0, 0.85, 0.0) - vPos);
    candleBump = clamp(0.5 + 0.5 * max(dot(n, c), 0.0) / max(dot(vN, c), 0.12), 0.0, 1.7);
  #endif
  #ifdef WET
    vec3 view = normalize(cameraPosition - vPos);
    float wet = smoothstep(0.86, 0.5, grime) * uWet;
    vec3 wn = normalize(mix(n, vN, wet * 0.93));
    vec3 h = normalize(l + view);
    spec = pow(max(dot(wn, h), 0.0), mix(24.0, 420.0, wet)) * mix(0.05, 2.4, wet) * (0.04 + 0.96 * pow(1.0 - max(dot(view, vN), 0.0), 4.0) + 0.12);
    albedo *= 1.0 - 0.4 * wet;
  #endif
  vec3 col = albedo * (uLampColor * uLampLevel * light.r * lampBump + uCandleColor * uCandle * light.g * candleBump);
  col += uLampColor * uLampLevel * spec * (0.25 + light.r);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <dithering_fragment>
}`;

const TILE = 2.4;

function shellGeometry(floor: boolean) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], lm: number[] = [], au: number[] = [];
  for (const q of lightmap.quads) {
    if ((q.kind === 'floor') !== floor) continue;
    const [o, u, v] = [q.o, q.u, q.v].map((a) => new THREE.Vector3(...(a as [number, number, number])));
    const n = u.clone().cross(v);
    const offset = q.o[0] * 0.31 + q.o[2] * 0.17;
    for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
      const p = o.clone().addScaledVector(u, a * q.us).addScaledVector(v, b * q.vs);
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
      au.push(u.x, u.y, u.z);
      uv.push((a * q.us + offset) / TILE, (b * q.vs) / TILE);
      // Atlas row 0 is v = 0 and the texture is not flipped.
      lm.push(q.rect[0] + a * q.rect[2], q.rect[1] + b * q.rect[3]);
    }
  }
  const g = new THREE.BufferGeometry();
  const set = (k: string, a: number[], s: number) => g.setAttribute(k, new THREE.Float32BufferAttribute(a, s));
  set('position', pos, 3); set('normal', nor, 3); set('uv', uv, 2); set('aLight', lm, 2); set('aU', au, 3);
  return g;
}

export function Shell() {
  const q = useQuality();
  const [wa, wn, fa, fn, lm] = useTex(['wall_a', 'wall_n', 'floor_a', 'floor_n', 'lightmap'], [{}, {}, {}, {}, { flipY: false }]);
  const parts = useMemo(() => {
    lm.wrapS = lm.wrapT = THREE.ClampToEdgeWrapping;
    lm.generateMipmaps = false;
    lm.minFilter = THREE.LinearFilter;
    lm.needsUpdate = true;
    return [false, true].map((floor) => ({
      geometry: shellGeometry(floor),
      material: new THREE.ShaderMaterial({
        vertexShader: vertex,
        fragmentShader: fragment,
        dithering: true,
        defines: { ...(q.normals ? { USE_BUMP: 1 } : {}), ...(floor ? { WET: 1 } : {}) },
        uniforms: {
          tAlbedo: { value: floor ? fa : wa }, tNormal: { value: floor ? fn : wn }, tLight: { value: lm },
          uLampColor: { value: lampColor }, uCandleColor: { value: new THREE.Color('#ff9a45') },
          uTint: { value: new THREE.Color(floor ? '#8b8c84' : '#9ba199') }, uLamp: { value: new THREE.Vector3(0, L.lamp.y, 0) },
          uLampLevel: { value: 1 }, uCandle: { value: 1 }, uWet: { value: 1 }, uContrast: { value: floor ? 1.5 : 1.35 },
        },
      }),
    }));
  }, [wa, wn, fa, fn, lm, q.normals]);
  useEffect(() => () => parts.forEach((p) => (p.geometry.dispose(), p.material.dispose())), [parts]);
  useFrame(() => {
    for (const { material } of parts) {
      material.uniforms.uLampLevel.value = atmos.lamp * 5.2;
      material.uniforms.uCandle.value = (candleLight.level[0] + candleLight.level[1]) * 0.085 * atmos.candle;
    }
  });
  return parts.map((p, i) => <mesh key={i} geometry={p.geometry} material={p.material} />);
}
