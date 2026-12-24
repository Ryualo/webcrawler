import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { atmos } from '../gameplay/atmosphere';
import { useQuality } from '../hooks/useQuality';
import { useSettings } from '../settings/settings';
import { lampColor } from '../scenes/lights';
import { L } from './layout';

/** Motes that only show where the lamp reaches them. All motion is in the vertex shader. */
export function Dust() {
  const { dust } = useQuality();
  const calm = useSettings((s) => s.reducedMotion);
  const height = useThree((s) => s.size.height * s.viewport.dpr);
  const { geometry, material } = useMemo(() => {
    const seed = new Float32Array(dust * 3);
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(seed, 3));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.2, 0), 4);
    return {
      geometry: g,
      material: new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { uTime: { value: 0 }, uLevel: { value: 1 }, uH: { value: 1 }, uColor: { value: lampColor } },
        vertexShader: `uniform float uTime, uLevel, uH; varying float vA;
          void main(){ vec3 s=position; float t=uTime*(.35+s.x*.5);
            vec3 p=vec3((s.x-.5)*3.6,s.y*2.3,(s.z-.5)*3.8);
            p+=vec3(sin(t*.31+s.y*40.),sin(t*.23+s.z*50.)*.7,cos(t*.27+s.x*45.))*.16;
            p.y=mod(p.y-uTime*.012*(.4+s.z),2.3);
            float r=length(p.xz)/(.25+(${L.lamp.y.toFixed(2)}-p.y)*.9);
            vec4 mv=viewMatrix*vec4(p,1.);
            vA=smoothstep(1.,.35,r)*uLevel*(.35+.65*sin(t*1.7+s.x*90.)*sin(t*1.1+s.z*70.))*smoothstep(.12,.5,-mv.z);
            gl_Position=projectionMatrix*mv; gl_PointSize=min(uH*(.0016+s.y*.0026)/-mv.z,9.); }`,
        fragmentShader: 'uniform vec3 uColor; varying float vA; void main(){ float d=length(gl_PointCoord-.5); gl_FragColor=vec4(uColor*max(vA,0.)*smoothstep(.5,.0,d)*.55,1.); }',
      }),
    };
  }, [dust]);
  useEffect(() => () => (geometry.dispose(), material.dispose()), [geometry, material]);
  useFrame(({ clock }) => {
    material.uniforms.uTime.value = calm ? clock.elapsedTime * 0.25 : clock.elapsedTime;
    material.uniforms.uLevel.value = atmos.lamp;
    material.uniforms.uH.value = height;
  });
  return <points geometry={geometry} material={material} renderOrder={6} />;
}
