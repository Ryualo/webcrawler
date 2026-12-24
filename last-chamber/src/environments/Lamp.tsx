import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { atmos } from '../gameplay/atmosphere';
import { useQuality } from '../hooks/useQuality';
import { lampColor } from '../scenes/lights';
import { Builder } from './builder';
import { L } from './layout';

/** The one fluorescent fixture, hung on two chains, with a soft cone of lit air beneath it. */
export function Lamp() {
  const q = useQuality();
  const group = useRef<THREE.Group>(null);
  const { w, l, y } = L.lamp;
  const parts = useMemo(() => {
    const hood = new Builder();
    hood.box(w, 0.02, l, [0, 0.075, 0]).box(0.09, 0.05, l * 0.94, [0, 0.105, 0]);
    for (const x of [-1, 1]) hood.box(0.012, 0.085, l, [x * (w / 2 + 0.012), 0.045, 0], [0, 0, x * 0.42]);
    for (const z of [-1, 1]) {
      hood.box(w * 0.9, 0.07, 0.012, [0, 0.045, (z * l) / 2]);
      hood.cyl(0.004, L.room.h - y - 0.1, [0, (L.room.h - y + 0.12) / 2, z * l * 0.36], undefined, 5);
      for (let i = 0; i < 9; i++) hood.add(new THREE.TorusGeometry(0.011, 0.003, 4, 8), { at: [0, 0.14 + i * 0.045, z * l * 0.36], rot: [0, i % 2 ? Math.PI / 2 : 0, 0] });
    }
    const tubes = new Builder();
    for (const x of [-1, 1]) tubes.cyl(0.014, l * 0.93, [x * 0.055, 0.035, 0], [Math.PI / 2, 0, 0], 10);
    return {
      hood: hood.build(), tubes: tubes.build(),
      hoodMat: new THREE.MeshStandardMaterial({ color: '#59605a', roughness: 0.6, metalness: 0.4 }),
      tubeMat: new THREE.MeshBasicMaterial({ color: '#fff', toneMapped: false }),
      cone: new THREE.CylinderGeometry(0.16, 1.55, y - 0.05, 40, 1, true),
      coneMat: new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        uniforms: { uLevel: { value: 1 }, uColor: { value: lampColor }, uTime: { value: 0 } },
        vertexShader: 'varying vec3 vP; varying vec3 vW; varying vec3 vN; void main(){ vP=position; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }',
        fragmentShader: `varying vec3 vP; varying vec3 vW; varying vec3 vN; uniform float uLevel; uniform vec3 uColor; uniform float uTime;
          void main(){ vec3 v=normalize(cameraPosition-vW); float edge=pow(abs(dot(v,vN)),2.6);
          float h=smoothstep(${(-y / 2).toFixed(2)},${(y / 2).toFixed(2)},vP.y);
          float drift=.82+.18*sin(vW.x*5.+uTime*.21+sin(vW.y*4.-uTime*.13)*2.);
          gl_FragColor=vec4(uColor*uLevel*edge*h*h*drift*.055,1.); }`,
      }),
    };
  }, [w, l, y]);
  useEffect(() => () => Object.values(parts).forEach((p) => p.dispose()), [parts]);
  useFrame(({ clock }) => {
    if (group.current) {
      group.current.rotation.z = atmos.sway;
      group.current.rotation.x = atmos.sway * 0.3;
    }
    const k = atmos.lamp;
    parts.tubeMat.color.copy(lampColor).multiplyScalar(0.06 + k * (q.post ? 3.2 : 1.15));
    parts.coneMat.uniforms.uLevel.value = k;
    parts.coneMat.uniforms.uTime.value = clock.elapsedTime;
  });
  return (
    <>
      {/* pivots at the ceiling */}
      <group ref={group} position={[0, L.room.h, 0]}>
        <group position={[0, y - L.room.h, 0]}>
          <mesh geometry={parts.hood} material={parts.hoodMat} />
          <mesh geometry={parts.tubes} material={parts.tubeMat} />
        </group>
      </group>
      {q.lightCone && <mesh geometry={parts.cone} material={parts.coneMat} position={[0, (y - 0.05) / 2, 0]} renderOrder={5} />}
    </>
  );
}
