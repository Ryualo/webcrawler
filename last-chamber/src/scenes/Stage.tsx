import { Canvas, useThree } from '@react-three/fiber';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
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

export function Stage() {
  const q = useQuality();
  const surface = useRef<HTMLDivElement>(null);
  const [generation, setGeneration] = useState(0);
  const [lost, setLost] = useState(false);
  const losses = useRef<number[]>([]);
  useLook(surface);

  // A lost context is replaced by a new canvas: everything in the scene rebuilds itself from state.
  const watch = useCallback(({ gl }: { gl: THREE.WebGLRenderer }) => {
    const c = gl.domElement;
    let dead = false;
    const revive = () => {
      if (dead) return;
      dead = true;
      setGeneration((n) => n + 1);
      setLost(false);
    };
    c.addEventListener('webglcontextlost', (e) => {
      // R3F also drops contexts on purpose when a canvas unmounts.
      if (!c.isConnected || dead) return;
      e.preventDefault();
      setLost(true);
      const now = Date.now();
      losses.current = [...losses.current.filter((t) => now - t < 60_000), now];
      if (losses.current.length >= 2) useSettings.getState().set({ graphics: 'low' });
      setTimeout(revive, 1_500);
    });
    c.addEventListener('webglcontextrestored', revive);
  }, []);

  return (
    <div ref={surface} className="stage" data-testid="stage" data-preset={q.preset}>
      <Canvas
        key={`${generation}-${q.post}`}
        dpr={q.dpr}
        shadows={q.shadows ? 'percentage' : false}
        gl={{ antialias: !q.post && q.preset !== 'low', powerPreference: 'high-performance', stencil: false, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.12 }}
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
      {!q.post && <div className="vignette" aria-hidden />}
      {lost && <p className="lost" role="status">The picture was lost. Restoring it.</p>}
    </div>
  );
}
