import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { MAX_NERVE, START_CANDLES, type Seat } from '../../shared/rules';
import { candlePos, tokenPos } from '../environments/layout';
import { useQuality } from '../hooks/useQuality';
import { serverNow } from '../networking/clock';
import { useGame } from '../stores/game';
import { useSettings } from '../settings/settings';
import { candleLight } from '../scenes/lights';
import { atmos } from './atmosphere';

const SPOTS: [number, number, number][] = [[-0.045, 0.082, 0.03], [0.038, 0.064, 0.048], [0.045, 0.094, -0.035], [-0.032, 0.056, -0.048]];
const N = START_CANDLES * 2;

/** Each player's lives, in wax. A lost candle gutters, smokes, and stays out. */
export function Candles() {
  const q = useQuality();
  const flames = useRef<THREE.InstancedMesh>(null);
  const wax = useRef<THREE.InstancedMesh>(null);
  /** Eased brightness and time of death per candle. */
  const st = useRef(Array.from({ length: N }, () => ({ level: 1, outAt: -1e9, lit: true })));
  const p = useMemo(() => {
    const prof = [[0, 0], [0.0155, 0], [0.0185, 0.03], [0.0165, 0.1], [0.0168, 0.5], [0.0158, 0.9], [0.0166, 0.985], [0.0148, 1.0], [0.0095, 0.965], [0, 0.955]];
    const body = new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), q.detail ? 18 : 10);
    const pos = body.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      // Runs of wax down the sides.
      const a = Math.atan2(pos.getZ(i), pos.getX(i));
      const k = 1 + 0.09 * Math.max(0, Math.sin(a * 5 + pos.getY(i) * 3)) * pos.getY(i);
      pos.setX(i, pos.getX(i) * k);
      pos.setZ(i, pos.getZ(i) * k);
    }
    body.computeVertexNormals();
    const flame = new THREE.PlaneGeometry(1, 1);
    const data = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
    flame.setAttribute('aData', data);
    return {
      body, flame, data,
      wick: new THREE.CylinderGeometry(0.0011, 0.0013, 0.011, 5),
      waxMat: new THREE.MeshStandardMaterial({ color: '#cbbf9f', roughness: 0.55, emissive: '#5a2a08', emissiveIntensity: 0.25 }),
      wickMat: new THREE.MeshStandardMaterial({ color: '#0c0a08', roughness: 1 }),
      flameMat: new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: { uTime: { value: 0 }, uBoost: { value: 1 } },
        // aData: x brightness, y seconds since it went out, z seed
        vertexShader: `attribute vec3 aData; varying vec2 v; varying vec3 vD; void main(){ v=uv; vD=aData;
          vec4 c=viewMatrix*modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.);
          vec3 up=(viewMatrix*vec4(0.,1.,0.,0.)).xyz; vec3 r=normalize(cross(up,vec3(0.,0.,1.)));
          c.xyz+=(r*position.x+up*(position.y+.36))*.15; gl_Position=projectionMatrix*c; }`,
        fragmentShader: `varying vec2 v; varying vec3 vD; uniform float uTime,uBoost;
          float h(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);} float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
          void main(){ vec2 p=(v-vec2(.5,.14))*vec2(1.,1.); float t=uTime*1.7+vD.z*17.;
            float sw=(n(vec2(t,p.y*3.-t))-.5)*.16*smoothstep(0.,.35,p.y)*(1.6-vD.x);
            float y=p.y/(.24*(.75+.25*vD.x)+.0001); float w=.036*sqrt(max(y+.14,0.))*(1.12-y)*1.5;
            float d=abs(p.x+sw)/max(w,.0005);
            float f=smoothstep(1.,.35,d)*step(-.14,y)*smoothstep(1.1,.72,y);
            vec3 c=mix(vec3(1.,.36,.06),vec3(1.,.84,.5),smoothstep(.15,.8,f*(1.15-y*.45)));
            c=mix(vec3(.1,.16,.5),c,smoothstep(-.05,.22,y));
            float halo=exp(-dot(p-vec2(0.,.09),p-vec2(0.,.09))*62.)*.17;
            vec3 col=(c*f*1.9+vec3(1.,.5,.16)*halo)*vD.x*uBoost;
            // smoke after death
            float s=vD.y; float sm=0.;
            if(s>0.&&s<5.){ float rise=p.y-min(s*.16,.7); float cx=(n(vec2(p.y*5.-s*.9,vD.z*9.))-.5)*.16*(p.y+.05)*3.;
              sm=smoothstep(.022+.06*p.y,0.,abs(p.x-cx))*smoothstep(-.02,.03,p.y)*smoothstep(.03,-.12,rise)*(1.-s/5.)*.42; }
            gl_FragColor=vec4(col+vec3(.20,.21,.20)*sm,sm*.8);
            #include <colorspace_fragment>
          }`,
      }),
    };
  }, [q.detail]);
  useEffect(() => () => [p.body, p.flame, p.wick, p.waxMat, p.wickMat, p.flameMat].forEach((x) => x.dispose()), [p]);
  const wicks = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const m = new THREE.Matrix4();
    for (const s of [0, 1] as Seat[]) {
      const [cx, cy, cz] = candlePos(s);
      SPOTS.forEach(([x, h, z], i) => {
        const k = s * START_CANDLES + i;
        const f = s === 0 ? 1 : -1;
        const at = [cx + x * f, cy, cz + z * f] as const;
        wax.current!.setMatrixAt(k, m.makeScale(1, h, 1).setPosition(...at));
        wicks.current!.setMatrixAt(k, m.identity().setPosition(at[0], cy + h + 0.002, at[2]));
        flames.current!.setMatrixAt(k, m.identity().setPosition(at[0], cy + h + 0.006, at[2]));
      });
    }
    for (const r of [wax, wicks, flames]) r.current!.instanceMatrix.needsUpdate = true;
  }, [p]);

  useFrame((_, delta) => {
    const { room } = useGame.getState();
    const now = serverNow();
    const g = room?.game;
    const calm = useSettings.getState().reducedMotion;
    p.flameMat.uniforms.uTime.value = calm ? 1 : (now / 1_000) % 10_000;
    p.flameMat.uniforms.uBoost.value = atmos.candle;
    for (const s of [0, 1] as Seat[]) {
      let count = room?.players[s] && g && g.phase !== 'lobby' ? room.players[s]!.candles : START_CANDLES;
      // The result arrives at once; the candles go out one by one.
      if (g?.phase === 'outcome' && g.outcome?.target === s) count = Math.min(START_CANDLES, count + g.outcome.lost - Math.min(g.outcome.lost, Math.max(0, Math.floor((now - g.phaseAt - 120) / 220) + 1)));
      let sum = 0;
      for (let i = 0; i < START_CANDLES; i++) {
        const k = s * START_CANDLES + i;
        const c = st.current[k];
        const lit = i < count;
        if (c.lit && !lit) c.outAt = now;
        c.lit = lit;
        const nervous = g?.phase === 'resolving' && g.pending?.target === s ? atmos.suspense : 0;
        const wob = calm ? 1 : 1 - (0.06 + nervous * 0.4) * (0.5 + 0.5 * Math.sin(now / (83 - nervous * 40) + k * 2.1) * Math.sin(now / 191 + k));
        c.level += ((lit ? wob : 0) - c.level) * Math.min(1, delta * (lit ? 9 : 14));
        sum += c.level;
        p.data.setXYZ(k, c.level, lit ? 0 : (now - c.outAt) / 1_000, k * 0.137 + 0.1);
      }
      candleLight.level[s] = sum;
    }
    p.data.needsUpdate = true;
  });

  return (
    <>
      <instancedMesh ref={wax} args={[p.body, p.waxMat, N]} castShadow receiveShadow frustumCulled={false} />
      <instancedMesh ref={wicks} args={[p.wick, p.wickMat, N]} frustumCulled={false} />
      <instancedMesh ref={flames} args={[p.flame, p.flameMat, N]} frustumCulled={false} renderOrder={7} />
      <Nerve />
    </>
  );
}

/** Nerve, as iron coins at each player's right hand. */
function Nerve() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const h = useRef([0, 0, 0, 0]);
  useFrame((_, dt) => {
    const { room } = useGame.getState();
    const m = new THREE.Matrix4();
    for (const s of [0, 1] as Seat[]) {
      const [x, y, z] = tokenPos(s);
      const n = room && room.game.phase !== 'lobby' ? (room.players[s]?.nerve ?? 0) : 0;
      for (let i = 0; i < MAX_NERVE; i++) {
        const k = s * MAX_NERVE + i;
        h.current[k] += ((i < n ? 1 : 0) - h.current[k]) * Math.min(1, dt * 7);
        const v = h.current[k];
        m.makeRotationY(i * 1.3 + s).scale(new THREE.Vector3(v, v, v)).setPosition(x + i * 0.012, y + 0.003 + i * 0.0055 + (1 - v) * 0.06, z + i * 0.014);
        ref.current!.setMatrixAt(k, m);
      }
    }
    ref.current!.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, MAX_NERVE * 2]} castShadow frustumCulled={false}>
      <cylinderGeometry args={[0.021, 0.0215, 0.0048, 28]} />
      <meshStandardMaterial color="#9a8f7a" metalness={0.95} roughness={0.32} />
    </instancedMesh>
  );
}
