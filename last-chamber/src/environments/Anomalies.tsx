import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { START_CANDLES } from '../../shared/rules';
import { type AnomalyId, anomalyActive, clockSeconds } from '../../shared/timeline';
import { serverNow } from '../networking/clock';
import { useGame } from '../stores/game';
import { Builder } from './builder';
import { chairParts, crate } from './Props';
import { L } from './layout';
import { canvasTexture, lcg, useTex } from './textures';

/**
 * The parts of the room that go wrong. Which, and when, is decided by the server; each switches
 * at the darkest moment of a blackout, so nobody ever sees it happen.
 */
function useAnomaly(id: AnomalyId): boolean {
  const [on, set] = useState(false);
  useFrame(() => {
    const v = anomalyActive(useGame.getState().room?.game.env ?? null, id, serverNow());
    if (v !== on) set(v);
  });
  return on;
}

function useDispose<T extends Record<string, { dispose(): void }>>(make: () => T): T {
  const v = useMemo(make, []);
  useEffect(() => () => Object.values(v).forEach((x) => x.dispose()), [v]);
  return v;
}

export function Anomalies() {
  return (
    <>
      <Clock />
      <Photo />
      <Tally />
      <EmptyChair />
      <Door />
      <Footprints />
      <UpperCrate />
      <Stain />
      <Intercom />
    </>
  );
}

function Clock() {
  const hands = [useRef<THREE.Mesh>(null), useRef<THREE.Mesh>(null), useRef<THREE.Mesh>(null)];
  const { x, y, z, r } = L.clock;
  const p = useDispose(() => ({
    face: canvasTexture(512, 512, (c) => {
      const rand = lcg(4);
      c.fillStyle = '#b9b39d';
      c.fillRect(0, 0, 512, 512);
      const g = c.createRadialGradient(256, 256, 120, 256, 256, 260);
      g.addColorStop(0, 'rgba(90,70,40,0)');
      g.addColorStop(1, 'rgba(60,42,20,.65)');
      c.fillStyle = g;
      c.fillRect(0, 0, 512, 512);
      c.translate(256, 256);
      c.fillStyle = c.strokeStyle = '#1b1a17';
      c.font = '400 54px Oranienbaum, serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      for (let i = 0; i < 60; i++) {
        const a = (i / 60) * Math.PI * 2;
        c.lineWidth = i % 5 ? 2 : 6;
        c.beginPath();
        c.moveTo(Math.sin(a) * 226, -Math.cos(a) * 226);
        c.lineTo(Math.sin(a) * (i % 5 ? 214 : 204), -Math.cos(a) * (i % 5 ? 214 : 204));
        c.stroke();
      }
      for (let i = 1; i <= 12; i++) c.fillText(String(i), Math.sin((i / 6) * Math.PI) * 168, -Math.cos((i / 6) * Math.PI) * 168 + 4);
      for (let i = 0; i < 260; i++) {
        c.fillStyle = `rgba(50,35,15,${rand() * 0.16})`;
        c.beginPath();
        c.arc((rand() - 0.5) * 500, (rand() - 0.5) * 500, rand() * 7, 0, 7);
        c.fill();
      }
    }),
    disc: new THREE.CircleGeometry(r, 40),
    rim: new THREE.TorusGeometry(r, 0.016, 10, 48),
    rimMat: new THREE.MeshStandardMaterial({ color: '#23211d', roughness: 0.45, metalness: 0.5 }),
    hour: hand(0.09, 0.011),
    minute: hand(0.135, 0.008),
    second: hand(0.145, 0.0035),
    handMat: new THREE.MeshStandardMaterial({ color: '#151412', roughness: 0.6 }),
    redMat: new THREE.MeshStandardMaterial({ color: '#5e1a14', roughness: 0.6 }),
  }));
  useFrame(() => {
    const now = serverNow();
    const s = clockSeconds(useGame.getState().room?.game.env ?? null, now);
    // It has never shown the right time: always near ten to three.
    const t = (((s % 43_200) + 43_200) % 43_200) + 9_000;
    const kick = Math.min(1, (now % 1_000) / 70);
    const turn = [t / 43_200, t / 3_600, (t - 1 + kick) / 60];
    hands.forEach((h, i) => h.current && (h.current.rotation.z = -turn[i] * Math.PI * 2));
  });
  return (
    <group position={[x + 0.03, y, z]} rotation={[0, Math.PI / 2, 0]}>
      <mesh geometry={p.disc}>
        <meshStandardMaterial map={p.face} roughness={0.7} />
      </mesh>
      <mesh geometry={p.rim} material={p.rimMat} />
      <mesh ref={hands[0]} geometry={p.hour} material={p.handMat} position-z={0.006} />
      <mesh ref={hands[1]} geometry={p.minute} material={p.handMat} position-z={0.009} />
      <mesh ref={hands[2]} geometry={p.second} material={p.redMat} position-z={0.012} />
    </group>
  );
}
function hand(len: number, w: number) {
  const g = new THREE.PlaneGeometry(w, len * 1.2);
  g.translate(0, len * 0.4, 0);
  return g;
}

function drawPhoto(missing: boolean) {
  return canvasTexture(384, 288, (c, w, h) => {
    const rand = lcg(12);
    c.fillStyle = '#57503f';
    c.fillRect(0, 0, w, h);
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#6e6650');
    g.addColorStop(0.6, '#4b4434');
    g.addColorStop(1, '#2b261c');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#2a251b';
    c.fillRect(w * 0.28, h * 0.62, w * 0.44, h * 0.05);
    c.fillRect(w * 0.32, h * 0.66, 6, h * 0.22);
    c.fillRect(w * 0.66, h * 0.66, 6, h * 0.22);
    const person = (x: number, dir: number) => {
      c.fillStyle = '#1b1711';
      c.beginPath();
      c.ellipse(x, h * 0.6, 34, 62, 0, Math.PI, 0);
      c.lineTo(x + 34, h * 0.86);
      c.lineTo(x - 34, h * 0.86);
      c.fill();
      c.fillStyle = '#8d8166';
      c.beginPath();
      c.ellipse(x + dir * 3, h * 0.34, 15, 20, 0, 0, 7);
      c.fill();
      // Both faces are rubbed out.
      c.strokeStyle = 'rgba(25,18,10,.85)';
      c.lineWidth = 2;
      for (let i = 0; i < 14; i++) {
        c.beginPath();
        c.moveTo(x - 18 + rand() * 36, h * 0.26 + rand() * 40);
        c.lineTo(x - 18 + rand() * 36, h * 0.26 + rand() * 40);
        c.stroke();
      }
    };
    person(w * 0.22, 1);
    if (!missing) person(w * 0.78, -1);
    else {
      c.strokeStyle = '#1b1711';
      c.lineWidth = 5;
      c.strokeRect(w * 0.73, h * 0.42, 44, 62);
    }
    for (let i = 0; i < 1_800; i++) {
      c.fillStyle = `rgba(${rand() < 0.5 ? '255,240,200' : '10,8,4'},${rand() * 0.09})`;
      c.fillRect(rand() * w, rand() * h, 2, 2);
    }
  });
}

function Photo() {
  const missing = useAnomaly('photo');
  const p = useDispose(() => ({
    both: drawPhoto(false),
    one: drawPhoto(true),
    frame: new Builder().box(0.4, 0.028, 0.02, [0, 0.15, 0]).box(0.4, 0.028, 0.02, [0, -0.15, 0]).box(0.028, 0.32, 0.02, [0.19, 0, 0]).box(0.028, 0.32, 0.02, [-0.19, 0, 0]).build(),
    plane: new THREE.PlaneGeometry(0.36, 0.28),
  }));
  const { x, y, z } = L.photo;
  return (
    <group position={[x - 0.012, y, z]} rotation={[0, -Math.PI / 2, missing ? 0.14 : 0.02]}>
      <mesh geometry={p.frame}>
        <meshStandardMaterial color="#2a1d12" roughness={0.6} />
      </mesh>
      <mesh geometry={p.plane}>
        <meshStandardMaterial map={missing ? p.one : p.both} roughness={0.35} />
      </mesh>
    </group>
  );
}

/** One scratch per candle lost, on a wall already full of older ones. */
function Tally() {
  const lost = useGame((s) => (s.room && s.room.game.phase !== 'lobby' ? START_CANDLES * 2 - (s.room.players[0]?.candles ?? 4) - (s.room.players[1]?.candles ?? 4) : 0));
  const on = useAnomaly('tally');
  const shown = on ? lost : 0;
  const tex = useMemo(
    () =>
      canvasTexture(512, 512, (c) => {
        c.clearRect(0, 0, 512, 512);
        const rand = lcg(77);
        const stroke = (i: number, fresh: boolean) => {
          const group = Math.floor(i / 5);
          const k = i % 5;
          const gx = 40 + (group % 4) * 112;
          const gy = 60 + Math.floor(group / 4) * 118;
          c.strokeStyle = fresh ? 'rgba(236,228,206,.95)' : `rgba(214,206,186,${0.22 + rand() * 0.2})`;
          c.lineWidth = fresh ? 4.5 : 3;
          c.beginPath();
          if (k < 4) {
            c.moveTo(gx + k * 17 + rand() * 4, gy + rand() * 8);
            c.lineTo(gx + k * 17 + rand() * 6, gy + 72 + rand() * 10);
          } else {
            c.moveTo(gx - 10, gy + 62);
            c.lineTo(gx + 66, gy + 14);
          }
          c.stroke();
        };
        const OLD = 58;
        for (let i = 0; i < OLD; i++) stroke(i, false);
        for (let i = 0; i < shown; i++) stroke(OLD + i, true);
      }),
    [shown],
  );
  useEffect(() => () => tex.dispose(), [tex]);
  const { x, y, z } = L.tally;
  return (
    <mesh position={[x - 0.004, y, z]} rotation={[0, -Math.PI / 2, 0]}>
      <planeGeometry args={[0.72, 0.72]} />
      <meshStandardMaterial map={tex} transparent roughness={0.9} polygonOffset polygonOffsetFactor={-2} />
    </mesh>
  );
}

/** A third chair, in the corner. Later it is not in the corner. */
function EmptyChair() {
  const moved = useAnomaly('chair');
  const p = useDispose(() => {
    const f = new Builder(), s = new Builder();
    chairParts(f, s, [0, 0, 0], 0);
    return { f: f.build(), s: s.build() };
  });
  const e = L.emptyChair;
  return (
    <group position={moved ? [1.22, 0, 0.08] : [e.x, 0, e.z]} rotation-y={moved ? -Math.PI / 2 : e.rot}>
      <mesh geometry={p.f} castShadow>
        <meshStandardMaterial color="#3b403d" metalness={0.6} roughness={0.55} />
      </mesh>
      <mesh geometry={p.s} castShadow receiveShadow>
        <meshStandardMaterial color="#4a3222" roughness={0.75} />
      </mesh>
    </group>
  );
}

function Door() {
  const ajar = useAnomaly('door');
  const [ma, mrm, mn] = useTex(['metal_a', 'metal_rm', 'metal_n'], [{ srgb: true }, {}, {}]);
  const { x, z, w, h } = L.door;
  const p = useDispose(() => {
    const b = new Builder();
    b.box(w, h, 0.05, [w / 2, h / 2, 0]);
    for (const y of [0.25, 1.0, 1.75]) b.box(w - 0.08, 0.07, 0.02, [w / 2, y, 0.033]);
    for (const y of [0.3, 1.7]) b.box(0.12, 0.05, 0.03, [0.05, y, 0.035]);
    for (let i = 0; i < 6; i++) for (const s of [0.05, w - 0.05]) b.sphere(0.011, [s, 0.12 + i * 0.36, 0.026], 6);
    b.add(new THREE.TorusGeometry(0.075, 0.011, 8, 24), { at: [w - 0.16, 1.02, 0.1] }).cyl(0.014, 0.1, [w - 0.16, 1.02, 0.05], [Math.PI / 2, 0, 0]);
    for (const a of [0, 1, 2]) b.cyl(0.007, 0.15, [w - 0.16, 1.02, 0.1], [0, 0, (a * Math.PI) / 3], 6);
    return { leaf: b.build(), hatch: new THREE.PlaneGeometry(0.3, 0.1), dark: new THREE.PlaneGeometry(w, h) };
  });
  return (
    <group position={[x - w / 2, 0, z]}>
      <mesh geometry={p.dark} position={[w / 2, h / 2, 0.006]}>
        <meshBasicMaterial color="#000" />
      </mesh>
      <group position={[0, 0, 0.05]} rotation-y={ajar ? -0.42 : 0}>
        <mesh geometry={p.leaf} castShadow receiveShadow>
          <meshStandardMaterial map={ma} roughnessMap={mrm} metalnessMap={mrm} normalMap={mn} color="#4d5a50" metalness={0.55} />
        </mesh>
        <mesh geometry={p.hatch} position={[w / 2, 1.55, 0.03]}>
          <meshBasicMaterial color="#020202" />
        </mesh>
      </group>
    </group>
  );
}

/** Wet prints, from the door to just behind seat 1, and no further. */
function Footprints() {
  const on = useAnomaly('footprints');
  const ref = useRef<THREE.InstancedMesh>(null);
  const p = useDispose(() => ({
    tex: canvasTexture(64, 128, (c) => {
      c.clearRect(0, 0, 64, 128);
      c.fillStyle = 'rgba(8,7,5,.85)';
      c.filter = 'blur(2px)';
      c.beginPath();
      c.ellipse(32, 44, 17, 27, 0, 0, 7);
      c.ellipse(32, 100, 13, 17, 0, 0, 7);
      c.fill();
      c.fillRect(24, 60, 13, 34);
      for (let i = 0; i < 5; i++) {
        c.beginPath();
        c.ellipse(16 + i * 8, 12 + Math.abs(i - 1) * 2.4, 4.6 - i * 0.4, 6 - i * 0.5, 0, 0, 7);
        c.fill();
      }
    }),
    plane: new THREE.PlaneGeometry(0.12, 0.26).rotateX(-Math.PI / 2),
  }));
  useEffect(() => {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const path = [[-0.72, -2.7], [-0.86, -2.42], [-0.66, -2.16], [-0.74, -1.88], [-0.5, -1.68], [-0.52, -1.42], [-0.3, -1.5], [-0.13, -1.46]];
    path.forEach(([x, z], i) => ref.current!.setMatrixAt(i, m.compose(new THREE.Vector3(x, 0.006, z), q.setFromAxisAngle(up, i > 5 ? Math.PI : Math.PI - 0.12 * i), new THREE.Vector3(i % 2 ? 1 : -1, 1, 1))));
    ref.current!.instanceMatrix.needsUpdate = true;
  }, []);
  return (
    <instancedMesh ref={ref} args={[p.plane, undefined, 8]} visible={on} frustumCulled={false}>
      <meshStandardMaterial map={p.tex} transparent roughness={0.12} depthWrite={false} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-2} />
    </instancedMesh>
  );
}

function UpperCrate() {
  const moved = useAnomaly('crate');
  const [wa, wn] = useTex(['wood_a', 'wood_n'], [{ srgb: true }]);
  const k = L.crates[1];
  const p = useDispose(() => {
    const b = new Builder();
    crate(b, k.w, k.h, k.d);
    return { g: b.build() };
  });
  return (
    <mesh geometry={p.g} position={moved ? [-1.75, 0, 0.55] : [k.x, k.y!, k.z]} rotation={[0, moved ? 1.2 : k.rot, 0]} castShadow receiveShadow>
      <meshStandardMaterial map={wa} normalMap={wn} color="#a89a86" roughness={0.85} />
    </mesh>
  );
}

/** Something is coming through the ceiling. */
function Stain() {
  const on = useAnomaly('stains');
  const p = useDispose(() => ({
    tex: canvasTexture(512, 512, (c) => {
      c.clearRect(0, 0, 512, 512);
      const rand = lcg(31);
      for (let k = 0; k < 90; k++) {
        const a = rand() * 7, r = rand() ** 0.7 * 170, s = 22 + rand() * 62;
        const x = 256 + Math.cos(a) * r, y = 256 + Math.sin(a) * r;
        const g = c.createRadialGradient(x, y, 0, x, y, s);
        g.addColorStop(0, 'rgba(18,10,6,.32)');
        g.addColorStop(0.82, 'rgba(24,14,8,.24)');
        g.addColorStop(1, 'rgba(24,14,8,0)');
        c.fillStyle = g;
        c.fillRect(0, 0, 512, 512);
      }
    }),
    plane: new THREE.PlaneGeometry(1.7, 1.7),
  }));
  return (
    <mesh geometry={p.plane} position={[0.55, L.room.h - 0.005, -0.4]} rotation={[Math.PI / 2, 0, 0]} visible={on}>
      <meshBasicMaterial map={p.tex} transparent depthWrite={false} polygonOffset polygonOffsetFactor={-2} />
    </mesh>
  );
}

function Intercom() {
  const led = useRef<THREE.MeshBasicMaterial>(null);
  const p = useDispose(() => {
    const b = new Builder().box(0.17, 0.25, 0.05, [0, 0, 0]);
    const s = new Builder();
    for (let i = 0; i < 6; i++) s.box(0.11, 0.006, 0.004, [0, 0.075 - i * 0.017, 0.026]);
    s.cyl(0.014, 0.012, [0, -0.07, 0.028], [Math.PI / 2, 0, 0], 12);
    return { body: b.build(), slots: s.build() };
  });
  useFrame(() => {
    // Lit whenever somebody is speaking.
    const g = useGame.getState();
    led.current?.color.set(g.peerTalking ? '#ff3b1c' : '#2a0805');
  });
  const { x, y, z } = L.intercom;
  return (
    <group position={[x, y, z + 0.025]}>
      <mesh geometry={p.body}>
        <meshStandardMaterial color="#6d6a5c" roughness={0.6} />
      </mesh>
      <mesh geometry={p.slots}>
        <meshStandardMaterial color="#0d0d0c" roughness={0.9} />
      </mesh>
      <mesh position={[0.055, -0.07, 0.028]}>
        <circleGeometry args={[0.006, 10]} />
        <meshBasicMaterial ref={led} />
      </mesh>
    </group>
  );
}
