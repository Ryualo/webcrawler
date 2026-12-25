import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Builder } from '../environments/builder';
import { L } from '../environments/layout';
import { useTex } from '../environments/textures';
import { useQuality } from '../hooks/useQuality';
import { serverNow } from '../networking/clock';
import { useGame } from '../stores/game';
import { needleAngle } from './needle';

const MAX = 7;
const R = 0.094;
const SEALED = new THREE.Color('#5a3a14'), HOLLOW = new THREE.Color('#9fb3ad'), MARKED = new THREE.Color('#4a0905'), HOT = new THREE.Color('#ff5a1e');

/**
 * The thing on the table: a squat iron drum with a ring of glass seals and a needle on top. It
 * shows the state of the game without a HUD: how many seals are left, whose turn it is, and who
 * the omen is meant for.
 */
export function Vessel() {
  const q = useQuality();
  const [ma, mrm, mn] = useTex(['metal_a', 'metal_rm', 'metal_n'], [{ srgb: true }, {}, {}]);
  const needle = useRef<THREE.Group>(null);
  const ring = useRef<THREE.InstancedMesh>(null);
  const cups = useRef<THREE.InstancedMesh>(null);
  const burst = useRef<THREE.Mesh>(null);
  const core = useRef<THREE.PointLight>(null);

  const p = useMemo(() => {
    const drum = new THREE.LatheGeometry(
      [[0, 0], [0.148, 0], [0.15, 0.008], [0.143, 0.014], [0.14, 0.05], [0.146, 0.056], [0.146, 0.066], [0.134, 0.074], [0.118, 0.079], [0.06, 0.081], [0.056, 0.09], [0.05, 0.096], [0, 0.098]].map(([x, y]) => new THREE.Vector2(x, y)),
      48,
    );
    const b = new Builder();
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      b.cyl(0.0045, 0.006, [Math.sin(a) * 0.143, 0.032, Math.cos(a) * 0.143], [Math.PI / 2, 0, -a], 6);
      b.box(0.006, 0.034, 0.004, [Math.sin(a + 0.196) * 0.1415, 0.032, Math.cos(a + 0.196) * 0.1415], [0, a + 0.196, 0]);
    }
    b.add(new THREE.TorusGeometry(0.052, 0.003, 6, 40), { at: [0, 0.094, 0], rot: [Math.PI / 2, 0, 0] });
    const n = new Builder();
    // A long tapered point, with a counterweight ring on the other end.
    n.add(new THREE.ConeGeometry(0.0085, 0.094, 4), { at: [0, 0.112, 0.078], rot: [Math.PI / 2, 0, 0] });
    n.box(0.007, 0.004, 0.085, [0, 0.112, 0]).add(new THREE.TorusGeometry(0.013, 0.0032, 6, 20), { at: [0, 0.112, -0.052], rot: [Math.PI / 2, 0, 0] });
    n.cyl(0.011, 0.022, [0, 0.108, 0], undefined, 14).sphere(0.0075, [0, 0.121, 0], 12);
    const dome = new THREE.SphereGeometry(0.0165, q.detail ? 18 : 10, q.detail ? 10 : 6, 0, Math.PI * 2, 0, Math.PI / 2);
    dome.scale(1, 0.62, 1);
    return {
      drum, trim: b.build(), needle: n.build(), dome, cup: new THREE.TorusGeometry(0.0185, 0.0034, 6, 18).rotateX(Math.PI / 2),
      iron: new THREE.MeshStandardMaterial({ map: ma, roughnessMap: mrm, metalnessMap: mrm, normalMap: q.normals ? mn : null, color: '#4a4541', metalness: 0.85, roughness: 0.95 }),
      brass: new THREE.MeshStandardMaterial({ color: '#8a6a38', metalness: 0.9, roughness: 0.36 }),
      glass: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.12, metalness: 0.1, emissive: '#ffffff', emissiveIntensity: 1 }),
      burst: new THREE.PlaneGeometry(1, 1),
      burstMat: new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, depthTest: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: { uT: { value: 1 }, uMarked: { value: 0 }, uTime: { value: 0 } },
        vertexShader: 'varying vec2 v; void main(){ v=uv; vec4 c=modelViewMatrix*vec4(0.,0.,0.,1.); float s=length(modelMatrix[0].xyz); gl_Position=projectionMatrix*(c+vec4(position.xy*s,0.,0.)); }',
        // Hollow: a breath of cold light. Marked: smoke that eats it.
        fragmentShader: `varying vec2 v; uniform float uT,uMarked,uTime;
          float h(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);} float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
          float fb(vec2 p){return n(p)*.55+n(p*2.1+3.)*.3+n(p*4.3+7.)*.15;}
          void main(){ vec2 p=v-vec2(.5,.18); p.x*=1.5; float up=p.y; vec2 q=vec2(p.x*(3.2-uT*1.4)/(1.+up*2.),up*3.-uT*1.5);
            float f=fb(q*2.2+uTime*.15); float body=smoothstep(.42,.0,length(p*vec2(1.,.62)-vec2(0.,uT*.22)))*smoothstep(0.,.08,uT)*(1.-smoothstep(.55,1.,uT));
            float a=body*smoothstep(.28,.72,f+.12);
            vec3 cold=vec3(.55,.66,.62)*a*.5; vec3 ember=vec3(1.,.22,.05)*pow(a,3.)*(1.-uT)*1.1;
            gl_FragColor=uMarked>.5?vec4(ember,a*.88):vec4(cold,a*.12); 
            #include <colorspace_fragment>
          }`,
      }),
    };
  }, [q.detail, q.normals, ma, mrm, mn]);
  useEffect(() => () => Object.values(p).forEach((x) => x.dispose()), [p]);

  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), c: new THREE.Color() }), []);
  useFrame(() => {
    const g = useGame.getState().room?.game;
    const now = serverNow();
    if (needle.current) needle.current.rotation.y = needleAngle(g, now);
    const total = g && g.sealsTotal ? g.sealsTotal : 6;
    const active = g && g.phase !== 'lobby' ? g.sealsTotal : 6;
    const dt = g ? now - g.phaseAt : 0;
    for (let i = 0; i < MAX; i++) {
      const a = ((i + 0.5) / total) * Math.PI * 2;
      const shown = i < total;
      tmp.m.makeTranslation(Math.sin(a) * R, 0.0795, Math.cos(a) * R);
      if (!shown) tmp.m.scale(new THREE.Vector3(0, 0, 0));
      cups.current!.setMatrixAt(i, tmp.m);
      const omen = g?.opened[i];
      const next = g && i === g.opened.length && i < active;
      let level = 0.55;
      if (!omen) {
        // New seals wake one after another at the start of a round.
        const wake = g?.phase === 'round' || g?.phase === 'finale' ? Math.min(1, Math.max(0, (dt - (g.phase === 'finale' ? 6_600 : 500) - i * 260) / 300)) : 1;
        tmp.c.copy(SEALED);
        level = 0.75 * wake;
        if (next && g.phase === 'resolving') {
          const s = Math.min(1, dt / ((g.deadline ?? now) - g.phaseAt));
          tmp.c.lerp(HOT, s * 0.55);
          level *= 1 + 2.2 * s * (0.7 + 0.3 * Math.sin(now / (90 - 50 * s)));
        } else if (next && g.phase === 'turn') level *= 1.25 + 0.35 * Math.sin(now / 420);
      } else {
        tmp.c.copy(omen === 'marked' ? MARKED : HOLLOW);
        level = omen === 'marked' ? 0.55 : 0.2;
        if (g!.phase === 'outcome' && i === g!.opened.length - 1) {
          const f = Math.exp(-dt / 700);
          if (omen === 'marked') tmp.c.lerp(HOT, f);
          level += f * 5;
        }
      }
      ring.current!.setMatrixAt(i, tmp.m);
      ring.current!.setColorAt(i, tmp.c.multiplyScalar(level));
    }
    ring.current!.instanceMatrix.needsUpdate = cups.current!.instanceMatrix.needsUpdate = true;
    if (ring.current!.instanceColor) ring.current!.instanceColor.needsUpdate = true;

    const showing = g?.phase === 'outcome' && g.outcome;
    const t = showing ? Math.min(1, dt / (g.outcome!.omen === 'marked' ? 3_000 : 1_900)) : 1;
    burst.current!.visible = t < 1;
    if (showing) {
      const a = ((g.opened.length - 0.5) / total) * Math.PI * 2;
      burst.current!.position.set(Math.sin(a) * R, 0.17, Math.cos(a) * R);
      p.burstMat.uniforms.uT.value = t;
      p.burstMat.uniforms.uMarked.value = g.outcome!.omen === 'marked' ? 1 : 0;
      p.burstMat.uniforms.uTime.value = now / 1_000 % 1_000;
    }
    const flash = showing ? Math.exp(-dt / 380) : 0;
    core.current!.intensity = flash * 0.55;
    core.current!.color.set(showing && g.outcome!.omen === 'marked' ? '#ff4a18' : '#cfe6df');
  });

  return (
    <group position={[0, L.table.top, 0]}>
      <mesh geometry={p.drum} material={p.iron} castShadow receiveShadow />
      <mesh geometry={p.trim} material={p.iron} />
      <group ref={needle}>
        <mesh geometry={p.needle} material={p.brass} castShadow />
      </group>
      <instancedMesh ref={cups} args={[p.cup, p.brass, MAX]} frustumCulled={false} />
      <instancedMesh ref={ring} args={[p.dome, undefined, MAX]} frustumCulled={false}>
        {/* Instance colour doubles as the glow, so a sealed omen is a dull ember behind glass. */}
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <mesh ref={burst} geometry={p.burst} material={p.burstMat} scale={0.42} visible={false} renderOrder={8} />
      <pointLight ref={core} position={[0, 0.22, 0]} intensity={0} distance={3} decay={1.6} />
    </group>
  );
}
