import { useFrame, useThree } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { METRICS } from '../characters/metrics';
import { audio } from '../audio/engine';
import { L, seatYaw, side } from '../environments/layout';
import { atmos, updateAtmosphere } from '../gameplay/atmosphere';
import { serverNow } from '../networking/clock';
import { settings } from '../settings/settings';
import { useGame } from '../stores/game';
import { live } from '../stores/live';
import { useView } from './view';

const UP = new THREE.Vector3(0, 1, 0);
const NONE = { x: 0, y: 0 };

/** Vertical field of view that keeps the opponent and the table in frame on any aspect ratio. */
function fovFor(aspect: number, base: number, minHorizontal: number) {
  const v = (2 * Math.atan(Math.tan((minHorizontal * Math.PI) / 360) / aspect) * 180) / Math.PI;
  return Math.min(78, Math.max(base, v));
}

export function CameraRig() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const v = useMemo(() => ({ pos: new THREE.Vector3(), look: new THREE.Vector3(), m: new THREE.Matrix4(), e: new THREE.Euler(0, 0, 0, 'YXZ') }), []);
  const s = useRef({ yaw: 0, pitch: 0, view: '', fov: 50, ox: 0, oy: 0, pos: new THREE.Vector3(), look: new THREE.Vector3() });

  // Runs before everything else in the frame: all other animation reads the atmosphere it sets.
  useFrame(({ clock, size }, delta) => {
    const dt = Math.min(delta, 0.1);
    const now = serverNow();
    const { room, seat } = useGame.getState();
    const { view, focus } = useView.getState();
    const { reducedMotion, cameraEffects } = settings();
    updateAtmosphere(now, room);
    const t = clock.elapsedTime;
    const calm = reducedMotion ? 0 : 1;
    const fx = cameraEffects && !reducedMotion ? 1 : 0;
    const aspect = size.width / size.height;
    // Turning to the other person is a cut too: the pan between them would cross the lamp.
    const shot = view === 'lobby' ? `${view}-${focus}` : view;
    const cut = s.current.view !== shot;
    s.current.view = shot;
    let fov = 50;
    // The waiting-room panel covers part of the screen; the person is centred in what is left.
    const { x: ox, y: oy } = view === 'lobby' ? useView.getState().inset : NONE;
    s.current.ox += (ox - s.current.ox) * (cut ? 1 : Math.min(1, dt * 5));
    s.current.oy += (oy - s.current.oy) * (cut ? 1 : Math.min(1, dt * 5));
    if (s.current.ox || s.current.oy) camera.setViewOffset(size.width, size.height, -s.current.ox / 2, s.current.oy / 2, size.width, size.height);
    else if (camera.view) camera.clearViewOffset();

    if (view === 'seat') {
      const me = room?.players[seat];
      const { eye, lift } = METRICS[me?.appearance.body ?? 'archivist'];
      const k = cut ? 1 : 1 - Math.exp(-dt * 22);
      s.current.yaw += (live.yaw - s.current.yaw) * k;
      s.current.pitch += (live.pitch - s.current.pitch) * k;
      const { yaw, pitch } = s.current;
      const breath = Math.sin(t * (1.35 + atmos.dread * 0.5 + atmos.suspense)) * calm;
      const g = room?.game;
      const since = g ? now - g.phaseAt : 0;
      const hit = g?.phase === 'outcome' && g.outcome?.omen === 'marked' ? Math.exp(-since / 420) * Math.min(1, since / 60) : 0;
      const kick = fx * hit * (g?.outcome?.target === seat ? 1 : 0.22);
      v.e.set(
        pitch + breath * 0.0022 + Math.sin(t * 0.37) * 0.003 * calm + kick * 0.075,
        seatYaw(seat) + yaw + Math.sin(t * 0.29 + 1) * 0.004 * calm,
        Math.sin(t * 0.21) * 0.003 * calm + kick * 0.045 * Math.sin(since / 60),
      );
      camera.quaternion.setFromEuler(v.e);
      // The eyes ride in front of the neck, so turning also moves them a little.
      const reach = 0.085;
      const y = Math.sin(pitch) * 0.05;
      const local = v.pos.set(-Math.sin(yaw) * reach, 0, -Math.cos(yaw) * reach).applyAxisAngle(UP, seatYaw(seat));
      camera.position.set(local.x, eye[0] + lift + y + breath * 0.0032 - kick * 0.012, side(seat) * (L.seatZ - eye[1] + reach) + local.z);
      fov = fovFor(aspect, 54, 46) - fx * atmos.suspense * 3.5;
      audio.setListener(camera.position.x, camera.position.y, camera.position.z, seatYaw(seat));
    } else {
      if (view === 'menu') {
        // Standing behind the empty chair.
        const a = calm * Math.sin(t * 0.06) * 0.17;
        v.pos.set(0.62 + a * 2.2, 1.34 + Math.sin(t * 0.09) * 0.05 * calm, 2.2 - Math.cos(t * 0.05) * 0.14 * calm);
        // Wide screens hold the figure to the right of the title.
        v.look.set(aspect > 1.2 ? -0.5 : 0.02, aspect > 1.2 ? 0.98 : 1.22, -0.8);
        fov = fovFor(aspect, 42, 34);
      } else {
        // Whoever is being looked at faces the camera, which stands just past the other chair.
        const who = focus === 'peer' ? 1 - seat : seat;
        const d = side(who as 0 | 1);
        if (focus === 'table') {
          v.pos.set(2.05, 1.42, 0.1);
          v.look.set(0, 0.95, 0);
          fov = fovFor(aspect, 50, 62);
        } else {
          v.pos.set(d * -0.42, 1.24, d * -0.5);
          v.look.set(0, 1.0, d * L.seatZ * 0.9);
          fov = fovFor(aspect, 44, 40);
        }
        v.pos.x += Math.sin(t * 0.11) * 0.03 * calm;
        v.pos.y += Math.sin(t * 0.13) * 0.015 * calm;
      }
      const k = cut ? 1 : 1 - Math.exp(-dt * 2.6);
      s.current.pos.lerp(v.pos, k);
      s.current.look.lerp(v.look, k);
      camera.position.copy(s.current.pos);
      camera.quaternion.setFromRotationMatrix(v.m.lookAt(s.current.pos, s.current.look, UP));
      v.e.setFromQuaternion(camera.quaternion);
      audio.setListener(camera.position.x, camera.position.y, camera.position.z, v.e.y);
    }
    s.current.fov += (fov - s.current.fov) * (cut ? 1 : Math.min(1, dt * 5));
    if (Math.abs(camera.fov - s.current.fov) > 0.01) {
      camera.fov = s.current.fov;
      camera.updateProjectionMatrix();
    }
  }, -10);
  return null;
}
