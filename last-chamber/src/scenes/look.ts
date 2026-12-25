import { useEffect } from 'react';
import { settings } from '../settings/settings';
import { live } from '../stores/live';
import { useUi } from '../stores/ui';
import { useView } from './view';

/** How far a seated person can turn. Enough to check the door behind you, not enough to leave. */
export const LIMIT = { yaw: 1.9, pitchUp: 0.95, pitchDown: -1.05 } as const;
export const REST_PITCH = -0.18;

export function resetLook() {
  live.yaw = 0;
  live.pitch = REST_PITCH;
}

export function turn(dx: number, dy: number, scale: number) {
  const k = settings().invertY ? -1 : 1;
  live.yaw = Math.max(-LIMIT.yaw, Math.min(LIMIT.yaw, live.yaw - dx * scale));
  live.pitch = Math.max(LIMIT.pitchDown, Math.min(LIMIT.pitchUp, live.pitch - dy * scale * k));
}

/** Click to capture the mouse, or just drag. On touch screens, drag anywhere that is not a button. */
export function useLook(surface: React.RefObject<HTMLElement | null>) {
  const active = useView((s) => s.view === 'seat');
  useEffect(() => {
    const el = surface.current;
    if (!el || !active) return;
    resetLook();
    let id: number | null = null;
    let x = 0, y = 0, moved = 0;
    const locked = () => document.pointerLockElement === el;
    const down = (e: PointerEvent) => {
      if (locked() || id !== null) return;
      id = e.pointerId;
      [x, y, moved] = [e.clientX, e.clientY, 0];
      el.setPointerCapture(id);
    };
    const move = (e: PointerEvent) => {
      if (locked()) return turn(e.movementX, e.movementY, 0.0021 * settings().mouse);
      if (e.pointerId !== id) return;
      const dx = e.clientX - x, dy = e.clientY - y;
      [x, y] = [e.clientX, e.clientY];
      moved += Math.abs(dx) + Math.abs(dy);
      // Dragging pulls the view on touch, and pushes it with a mouse.
      if (e.pointerType === 'touch') turn(-dx, -dy, (2.6 / Math.min(innerWidth, 900)) * settings().touch);
      else turn(dx, dy, 0.0036 * settings().mouse);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = null;
      // Some browsers refuse, or return nothing instead of a promise. Dragging still works.
      if (e.type === 'pointerup' && e.pointerType === 'mouse' && moved < 6) Promise.resolve(el.requestPointerLock?.()).catch(() => {});
    };
    const change = () => useUi.setState({ locked: locked() });
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    document.addEventListener('pointerlockchange', change);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      document.removeEventListener('pointerlockchange', change);
      if (locked()) document.exitPointerLock();
      useUi.setState({ locked: false });
      live.yaw = live.pitch = 0;
    };
  }, [active, surface]);
}
