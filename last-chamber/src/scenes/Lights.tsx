import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { L, candlePos } from '../environments/layout';
import { atmos } from '../gameplay/atmosphere';
import { useQuality } from '../hooks/useQuality';
import { candleLight, lampColor } from './lights';

const COLORS = { early: new THREE.Color('#e4ece4'), middle: new THREE.Color('#dfe8d8'), late: new THREE.Color('#cfdcae'), final: new THREE.Color('#d8c39a') };

/** Real-time lights for everything that is not baked: people, table, props. */
export function Lights() {
  const q = useQuality();
  const { gl, scene } = useThree();
  const spot = useRef<THREE.SpotLight>(null);
  const fill = useRef<THREE.PointLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const candles = [useRef<THREE.PointLight>(null), useRef<THREE.PointLight>(null)];
  const target = useMemo(() => new THREE.Object3D(), []);

  // A tiny reflection environment: a dark room with one bright tube. Gives eyes and metal a glint.
  useEffect(() => {
    const s = new THREE.Scene();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(6, 4, 8), new THREE.MeshBasicMaterial({ color: '#15181a', side: THREE.BackSide }));
    const tube = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.1, 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(16, 17, 16) }));
    tube.position.y = 1.5;
    const glow = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.05, 1.6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 0.26, 0.1) }));
    glow.position.y = -1.2;
    s.add(wall, tube, glow);
    const pm = new THREE.PMREMGenerator(gl);
    const rt = pm.fromScene(s, 0.03);
    scene.environment = rt.texture;
    pm.dispose();
    s.traverse((o) => o instanceof THREE.Mesh && (o.geometry.dispose(), (o.material as THREE.Material).dispose()));
    return () => {
      scene.environment = null;
      rt.dispose();
    };
  }, [gl, scene]);

  useFrame((_, dt) => {
    lampColor.lerp(COLORS[atmos.stage], Math.min(1, dt * 0.6));
    const { lamp, sway } = atmos;
    if (spot.current) {
      spot.current.intensity = 12.5 * lamp;
      spot.current.color.copy(lampColor);
      target.position.set(Math.sin(sway) * 2.2, 0, Math.sin(sway * 0.6) * 0.5);
      spot.current.position.set(Math.sin(sway) * 0.3, L.lamp.y - 0.06, 0);
    }
    if (fill.current) {
      fill.current.intensity = 1.25 * lamp;
      fill.current.color.copy(lampColor);
    }
    if (hemi.current) hemi.current.intensity = 0.4 * lamp + 0.06;
    scene.environmentIntensity = 0.3 * lamp + 0.05;
    candles.forEach((c, i) => c.current && (c.current.intensity = 0.2 * (candleLight.level[i] / 4) ** 0.6 * atmos.candle));
  });

  return (
    <>
      <primitive object={target} />
      <spotLight
        key={q.shadows}
        ref={spot}
        target={target}
        angle={1.18}
        penumbra={0.85}
        decay={1.7}
        castShadow={q.shadows > 0}
        shadow-mapSize={[q.shadows || 1, q.shadows || 1]}
        shadow-bias={-0.0006}
        shadow-normalBias={0.012}
        shadow-radius={3}
        shadow-camera-near={0.3}
        shadow-camera-far={3.4}
      />
      <pointLight ref={fill} position={[0, L.lamp.y - 0.25, 0]} decay={1.5} distance={8} />
      <hemisphereLight ref={hemi} args={['#c9d4cd', '#3a3126', 0.2]} />
      {([0, 1] as const).map((s) => {
        const [x, y, z] = candlePos(s);
        return <pointLight key={s} ref={candles[s]} color="#ff8f3d" position={[x * 0.82, y + 0.24, z * 0.8]} decay={1.3} distance={5} />;
      })}
    </>
  );
}
