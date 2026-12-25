import { Canvas, useThree } from '@react-three/fiber';
import { Component, type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Character, preloadCharacters } from '../characters/Character';
import { Anomalies } from '../environments/Anomalies';
import { Dust } from '../environments/Dust';
import { Lamp } from '../environments/Lamp';
import { StaticProps } from '../environments/Props';
import { Shell } from '../environments/Shell';
import { Candles } from '../gameplay/Candles';
import { Vessel } from '../gameplay/Vessel';
import { useQuality } from '../hooks/useQuality';
import { useSettings } from '../settings/settings';
import { useGame } from '../stores/game';
import type { Appearance } from '../../shared/characters';
import type { Seat } from '../../shared/rules';
import { CameraRig } from './CameraRig';
import { Lights } from './Lights';
import { useLook } from './look';
import { Performance } from './Performance';
import { PostFX } from './PostFX';
import { useView } from './view';

/** Someone is already seated when you arrive. */
const HOST: Appearance = { body: 'archivist', outfit: 'suit', dye: 'ash' };

function People() {
  const view = useView((s) => s.view);
  const a = useGame((s) => s.room?.players[0]?.appearance);
  const b = useGame((s) => s.room?.players[1]?.appearance);
  const mySeat = useGame((s) => s.seat);
  const seated: (Appearance | undefined)[] = view === 'menu' ? [undefined, HOST] : [a, b];
  return seated.map(
    (x, i) =>
      x && (
        // Its own boundary: a new outfit loading must not blank the room.
        <Suspense key={i} fallback={null}>
          <Character seat={i as Seat} appearance={x} firstPerson={view === 'seat' && i === mySeat} />
        </Suspense>
      ),
  );
}

/** Compiles every material before the first visible frame, then lifts the veil. */
function Ready() {
  const { gl, scene, camera } = useThree();
  const low = useQuality().lod === 'low';
  useEffect(() => {
    let live = true;
    const done = () => live && useView.setState({ loaded: true });
    const compile = gl.compileAsync(scene, camera).catch(() => {});
    void Promise.race([compile, new Promise((r) => setTimeout(r, 4_000))]).then(() => requestAnimationFrame(done));
    preloadCharacters(low);
    return () => void (live = false);
  }, [gl, scene, camera, low]);
  return null;
}

/** Creating a renderer can fail while the graphics driver is still recovering. */
class Guard extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  componentDidCatch = () => this.props.onError();
  render = () => (this.state.failed ? null : this.props.children);
}

function canDraw() {
  const gl = document.createElement('canvas').getContext('webgl2');
  const ok = !!gl && !gl.isContextLost() && !!gl.getShaderPrecisionFormat(gl.VERTEX_SHADER, gl.HIGH_FLOAT);
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return ok;
}

export function Stage() {
  const q = useQuality();
  const surface = useRef<HTMLDivElement>(null);
  const [generation, setGeneration] = useState(0);
  const [lost, setLost] = useState(false);
  const losses = useRef<number[]>([]);
  useLook(surface);

  const timer = useRef(0);
  const hopeless = losses.current.length > 5;

  // A lost context is replaced by a new canvas: everything in the scene rebuilds itself from state.
  const replace = useCallback(() => {
    setLost(true);
    const now = Date.now();
    losses.current = [...losses.current.filter((t) => now - t < 60_000), now];
    if (losses.current.length >= 2) useSettings.getState().set({ graphics: 'low' });
    if (losses.current.length > 5) return;
    const attempt = () => {
      if (!canDraw()) return void (timer.current = window.setTimeout(attempt, 1_500));
      setGeneration((n) => n + 1);
      setLost(false);
    };
    clearTimeout(timer.current);
    timer.current = window.setTimeout(attempt, 1_200);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const watch = useCallback(({ gl }: { gl: THREE.WebGLRenderer }) => {
    const c = gl.domElement;
    c.addEventListener('webglcontextlost', (e) => {
      // R3F also drops contexts on purpose, after a canvas has left the page.
      if (!c.isConnected) return;
      e.preventDefault();
      replace();
    });
  }, [replace]);

  return (
    <div ref={surface} className="stage" data-testid="stage" data-preset={q.preset}>
      <Guard key={`${generation}-${q.post}`} onError={replace}>
      <Canvas
        dpr={q.dpr}
        shadows={q.shadows ? 'percentage' : false}
        gl={{ antialias: !q.post && q.preset !== 'low', powerPreference: 'high-performance', stencil: false, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.0 }}
        camera={{ fov: 50, near: 0.04, far: 24, position: [0.6, 1.3, 2.2] }}
        onCreated={watch}
      >
        <color attach="background" args={['#020303']} />
        <CameraRig />
        <Lights />
        <Suspense fallback={null}>
          <Shell />
          <StaticProps />
          <Lamp />
          <Anomalies />
          <Vessel />
          <Candles />
          <Dust />
          <People />
          <Ready />
        </Suspense>
        {q.post && <PostFX />}
        <Performance />
      </Canvas>
      </Guard>
      {!q.post && <div className="vignette" aria-hidden />}
      {lost && <p className="lost p-6 text-center" role="status">{hopeless ? 'Your graphics driver keeps failing. Close other tabs and reload this page; your seat is kept.' : 'The picture was lost. Restoring it.'}</p>}
    </div>
  );
}
