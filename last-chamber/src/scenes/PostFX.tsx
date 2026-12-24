import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { atmos } from '../gameplay/atmosphere';
import { useQuality } from '../hooks/useQuality';
import { settings } from '../settings/settings';

/** Lens and film. Distortion bends the edges of the frame only: the table always stays readable. */
const Grade = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uDist: { value: 0 }, uGrain: { value: 1 }, uAspect: { value: 1.7 } },
  vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec2 v; uniform sampler2D tDiffuse; uniform float uTime,uDist,uGrain,uAspect;
    float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
    void main(){
      vec2 c=v-.5; float r=dot(c*vec2(min(uAspect,1.8),1.),c*vec2(min(uAspect,1.8),1.));
      float e=smoothstep(.06,.5,r);
      vec2 uv=v+c*uDist*e*(-.16+.05*sin(uTime*2.3))+vec2(sin(v.y*21.+uTime*3.1),cos(v.x*17.-uTime*2.7))*.004*uDist*e;
      vec2 ab=c*r*(.004+.03*uDist);
      vec3 col=vec3(texture2D(tDiffuse,uv+ab).r,texture2D(tDiffuse,uv).g,texture2D(tDiffuse,uv-ab).b);
      float l=dot(col,vec3(.299,.587,.114));
      col=mix(col,vec3(l)*vec3(.94,1.01,.97),.16+.35*uDist*e);
      col*=1.-smoothstep(.12,.95,r)*.72;
      col+=(h(gl_FragCoord.xy+fract(uTime)*917.)-.5)*(.05*uGrain)*(1.-l*.6);
      gl_FragColor=vec4(col,1.);
    }`,
};

export function PostFX() {
  const q = useQuality();
  const { gl, scene, camera, size, viewport } = useThree();
  const fx = useMemo(() => {
    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: q.msaa });
    const composer = new EffectComposer(gl, target);
    const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.34, 0.55, 0.86);
    const grade = new ShaderPass(Grade);
    composer.addPass(new RenderPass(scene, camera));
    if (q.bloom) composer.addPass(bloom);
    composer.addPass(new OutputPass());
    composer.addPass(grade);
    return { composer, bloom, grade };
  }, [gl, scene, camera, q.msaa, q.bloom]);
  useEffect(() => {
    fx.composer.setPixelRatio(viewport.dpr);
    fx.composer.setSize(size.width, size.height);
    fx.grade.uniforms.uAspect.value = size.width / size.height;
  }, [fx, size, viewport.dpr]);
  useEffect(
    () => () => {
      for (const p of fx.composer.passes) p.dispose();
      fx.bloom.dispose();
      fx.composer.dispose();
    },
    [fx],
  );
  useFrame(({ clock }, dt) => {
    const s = settings();
    const u = fx.grade.uniforms;
    u.uTime.value = s.reducedMotion ? 0 : clock.elapsedTime % 100;
    u.uDist.value = s.distortion && !s.reducedMotion ? atmos.distortion : 0;
    fx.composer.render(dt);
  }, 1);
  return null;
}
