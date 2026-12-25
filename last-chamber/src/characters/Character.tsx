import { useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { type Appearance, BODIES, DYES } from '../../shared/characters';
import type { Seat } from '../../shared/rules';
import { L, side } from '../environments/layout';
import { patient } from '../environments/patient';
import { useTex } from '../environments/textures';
import { atmos } from '../gameplay/atmosphere';
import { useQuality } from '../hooks/useQuality';
import { serverNow } from '../networking/clock';
import { settings } from '../settings/settings';
import { useGame } from '../stores/game';
import { live } from '../stores/live';
import { voice } from '../voice/controller';
import { animate } from './animate';
import { METRICS } from './metrics';
import { Rig } from './rig';

const OUTFIT_NODES = ['knit', 'suit', 'hood'];
export const modelUrl = (body: string, low: boolean) => `/models/${body}/${body}${low ? '-low' : ''}.glb`;

/** Baked occlusion goes fully black where layers of cloth touch, which reads as a tear. Keep it a shadow. */
function liftOcclusion(g: THREE.BufferGeometry, floor: number) {
  const c = g.attributes.color;
  if (!c || g.userData.lifted) return;
  g.userData.lifted = true;
  for (let i = 0; i < c.count; i++) {
    const m = Math.max(c.getX(i), c.getY(i), c.getZ(i), 1e-3);
    if (m >= floor) continue;
    const k = floor / m;
    // Pulled halfway to grey as well: deep shadow on skin was turning red.
    const tone = (v: number) => (v * k + floor) / 2;
    c.setXYZ(i, tone(c.getX(i)), tone(c.getY(i)), tone(c.getZ(i)));
  }
  c.needsUpdate = true;
}

export function preloadCharacters(low: boolean) {
  for (const b of BODIES) useGLTF.preload(modelUrl(b.id, low), false, true, patient);
}

/**
 * A seated person. `firstPerson` renders your own body from inside: the head is folded away and
 * the camera sits where the eyes were.
 */
export function Character({ seat, appearance, firstPerson }: { seat: Seat; appearance: Appearance; firstPerson: boolean }) {
  const q = useQuality();
  const { body, outfit, dye } = appearance;
  const { scene } = useGLTF(modelUrl(body, q.lod === 'low'), false, true, patient);
  const [skin, skinN, skinR, eye, hair, knitN, weaveN] = useTex(
    [`/models/${body}/skin.webp`, `/models/${body}/skin_n.webp`, `/models/${body}/skin_r.webp`, `/models/${body}/eye.webp`, '/models/hair.webp', 'knit_n', 'weave_n'],
    [{ srgb: true, flipY: false }, { flipY: false }, { flipY: false }, { srgb: true, flipY: false }, { srgb: true }],
  );
  const group = useRef<THREE.Group>(null);

  const materials = useMemo(() => {
    const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, ...o });
    const n = (t: THREE.Texture) => (q.normals ? t : null);
    const cloth = outfit === 'knit' ? knitN : weaveN;
    const fine = weaveN;
    const scale = new THREE.Vector2(outfit === 'knit' ? 0.9 : 0.45, outfit === 'knit' ? 0.9 : 0.45);
    return {
      skin: std({ map: skin, normalMap: n(skinN), roughnessMap: skinR, roughness: 1, normalScale: new THREE.Vector2(0.8, 0.8) }),
      eye: std({ map: eye, roughness: 0.08, envMapIntensity: 2.4 }),
      hair: std({ map: hair, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.5 }),
      main: std({ normalMap: n(cloth), normalScale: scale, side: THREE.DoubleSide }),
      shirt: std({ color: '#a39c8a', side: THREE.DoubleSide }),
      tie: std({ color: '#33130f', side: THREE.DoubleSide, roughness: 0.6 }),
      trousers: std({ color: '#1c1d1f', normalMap: n(fine), normalScale: new THREE.Vector2(0.4, 0.4) }),
      shoe: std({ color: '#100e0c', roughness: 0.5 }),
    } as Record<string, THREE.MeshStandardMaterial>;
  }, [skin, skinN, skinR, eye, hair, knitN, weaveN, q.normals, outfit]);
  useEffect(() => void materials.main.color.set(DYES.find((d) => d.id === dye)!.color).multiplyScalar(0.72), [materials, dye]);
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials]);

  const { root, rig } = useMemo(() => {
    const root = clone(scene) as THREE.Group;
    // Built before rendering, so the bind positions are read from an unposed skeleton.
    const rig = new Rig(root);
    return { root, rig };
  }, [scene]);
  useEffect(
    () => () => {
      root.traverse((o) => (o as THREE.SkinnedMesh).isSkinnedMesh && (o as THREE.SkinnedMesh).skeleton.dispose());
    },
    [root],
  );

  useEffect(() => {
    for (const node of root.children) {
      const name = node.name;
      const visible = !OUTFIT_NODES.includes(name) || name === outfit;
      node.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const key = (m.material as THREE.Material).name || (m.userData.mat as string);
        m.userData.mat = key;
        if (key !== 'hair' && key !== 'eye') liftOcclusion(m.geometry, key === 'skin' ? 0.4 : 0.5);
        m.material = materials[key] ?? materials.main;
        m.castShadow = m.receiveShadow = true;
        // Skinned bounds are computed from the bind pose; the figure never leaves its chair.
        m.frustumCulled = false;
        m.visible = visible && !(key === 'hair' && (outfit === 'hood' || firstPerson)) && !(key === 'eye' && firstPerson);
      });
    }
    // Folding the head to a point leaves the hands and collar, which is all you see of yourself.
    rig.bones.head.scale.setScalar(firstPerson ? 0.0001 : 1);
    if (firstPerson) {
      rig.rot('neck');
      rig.rot('head');
      rig.bones.neck.scale.setScalar(0.5);
    } else rig.bones.neck.scale.setScalar(1);
  }, [root, rig, materials, outfit, firstPerson]);

  const smooth = useRef({ yaw: 0, pitch: 0, voice: 0, tension: 0, absent: 0 });
  const metric = METRICS[body];
  const mouth = useMemo(() => new THREE.Vector3(), []);

  useFrame((_, dt) => {
    const { room, seat: mySeat } = useGame.getState();
    const g = room?.game;
    const now = serverNow();
    const s = smooth.current;
    const mine = seat === mySeat;
    const k = Math.min(1, dt * 7);
    const since = g ? now - g.phaseAt : 0;
    s.yaw += ((mine ? live.yaw : live.peerYaw) - s.yaw) * k;
    s.pitch += ((mine ? live.pitch : live.peerPitch) - s.pitch) * k;
    s.voice += ((mine ? live.myVoice : live.peerVoice) - s.voice) * Math.min(1, dt * 18);
    const targeted = g?.phase === 'resolving' && g.pending?.target === seat;
    const want = (g?.phase === 'resolving' ? atmos.suspense * (targeted ? 1 : 0.35) : 0) + (g && g.phase !== 'lobby' ? atmos.dread * 0.35 : 0) + (g?.phase === 'finale' ? 0.4 : 0);
    s.tension += (Math.min(1, want) - s.tension) * Math.min(1, dt * 4);
    s.absent += ((room?.players[seat]?.connected === false ? 1 : 0) - s.absent) * Math.min(1, dt * 1.4);
    const o = g?.phase === 'outcome' && g.outcome?.target === seat ? g.outcome : null;
    const gesture = live.gestures[seat];
    animate(
      rig,
      {
        t: now / 1_000 % 100_000, seed: seat ? 0.37 : 0.81, yaw: s.yaw, pitch: s.pitch, voice: s.voice, tension: s.tension,
        hitAt: o?.omen === 'marked' ? since : -1, spareAt: o?.omen === 'hollow' ? since : -1,
        gesture: gesture && now - gesture.at < 5_000 ? { kind: gesture.kind, ms: now - gesture.at } : null, absent: s.absent, calm: settings().reducedMotion,
      },
      firstPerson,
    );
    // When the light comes back the other chair is empty: they left, or they did not.
    const gone = g?.phase === 'over' && !mine && since > 1_900;
    if (group.current) group.current.visible = !gone;
    if (!mine) {
      rig.bones.head.getWorldPosition(mouth);
      voice.place(mouth.x, mouth.y + 0.04, mouth.z - side(seat) * 0.1);
    }
  });

  return (
    <group ref={group} position={[0, metric.lift, side(seat) * L.seatZ]} rotation-y={seat === 0 ? Math.PI : 0}>
      <primitive object={root} />
    </group>
  );
}
