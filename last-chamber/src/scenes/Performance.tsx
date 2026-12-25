import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { useQuality } from '../hooks/useQuality';
import { useAuto } from '../settings/quality';
import { useSettings } from '../settings/settings';

/** Latest frame statistics, for the settings screen and the tests. */
export const perf = { fps: 0, scale: 1, memory: () => ({ geometries: 0, textures: 0, programs: 0, calls: 0, triangles: 0 }) };

/**
 * Adaptive resolution. Drops render scale when frames run long, then (in Auto) steps down a
 * preset. If a drop changes nothing the frame rate is capped by something else, such as a phone's
 * low-power mode, and the picture is left alone.
 */
export function Performance() {
  const q = useQuality();
  const auto = useSettings((s) => s.graphics === 'auto');
  const setDpr = useThree((s) => s.setDpr);
  const gl = useThree((s) => s.gl);
  const st = useRef({ time: 0, frames: 0, scale: 1, before: 0, hold: 0, good: 0 });
  const apply = (scale: number) => {
    st.current.scale = perf.scale = scale;
    setDpr(Math.max(0.5, Math.min(window.devicePixelRatio || 1, q.dpr) * scale));
  };
  useEffect(() => {
    Object.assign(st.current, { time: -1.5, frames: 0, before: 0, hold: 0, good: 0 });
    apply(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.preset]);

  useEffect(() => {
    perf.memory = () => ({ geometries: gl.info.memory.geometries, textures: gl.info.memory.textures, programs: gl.info.programs?.length ?? 0, calls: gl.info.render.calls, triangles: gl.info.render.triangles });
  }, [gl]);

  useFrame((_, dt) => {
    const s = st.current;
    // A long gap is a hidden tab or a shader compile, not a slow machine.
    if (dt > 0.5) return;
    s.time += dt;
    if (s.time < 0) return;
    s.frames++;
    if (s.time < 2) return;
    const fps = s.frames / s.time;
    perf.fps = fps;
    s.time = s.frames = 0;
    if (s.hold > 0) return void s.hold--;
    if (s.before) {
      const helped = fps > s.before * 1.08;
      s.before = 0;
      if (!helped) {
        apply(1);
        s.hold = 15;
        if (auto && fps < 26) useAuto.getState().stepDown();
        return;
      }
    }
    if (fps < 45) {
      s.good = 0;
      if (s.scale > 0.62) {
        s.before = fps;
        apply(Math.max(0.6, s.scale * 0.82));
      } else if (auto && useAuto.getState().stepDown()) s.before = 0;
      else s.hold = 10;
    } else if (fps > 57 && s.scale < 1 && ++s.good >= 6) {
      s.good = 0;
      s.hold = 3;
      apply(Math.min(1, s.scale / 0.82));
    }
  });
  return null;
}
