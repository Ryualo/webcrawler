import { live } from '../stores/live';
import { connection } from './connection';

/** Shares where I am looking, at most ten times a second and only when it changes. */
let last = { yaw: 9, pitch: 9 };
export function startPose() {
  const id = setInterval(() => {
    if (Math.abs(live.yaw - last.yaw) + Math.abs(live.pitch - last.pitch) < 0.012) return;
    last = { yaw: live.yaw, pitch: live.pitch };
    connection.send({ t: 'pose', yaw: +live.yaw.toFixed(3), pitch: +live.pitch.toFixed(3) });
  }, 100);
  return () => {
    clearInterval(id);
    last = { yaw: 9, pitch: 9 };
  };
}
