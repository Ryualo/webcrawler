import { useEffect, useRef } from 'react';
import { Game } from '../game/Game';
import { get, set, useStore } from '../state/store';
import { bind } from './game';
import { Hud } from './Hud';
import { Ended, Loading, MainMenu, PauseMenu, Unsupported } from './Menus';

export function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const screen = useStore((s) => s.screen);
  const lost = useStore((s) => s.contextLost);
  useEffect(() => {
    const g = new Game(canvas.current!);
    bind(g);
    if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { __infinite: { game: g, get, set } });
    g.boot().catch((e: Error) => { console.error(e); set({ screen: 'unsupported', error: e.message }); });
    return () => { g.dispose(); bind(null); };
  }, []);
  return (
    <main className={`app is-${screen}`}>
      <div className="stage"><canvas ref={canvas} aria-label="INFINITE, first-person view" /></div>
      {screen === 'unsupported' && <Unsupported />}
      {(screen === 'boot' || screen === 'loading') && <Loading />}
      {screen === 'menu' && <MainMenu />}
      {(screen === 'playing' || screen === 'paused') && <Hud />}
      {screen === 'paused' && <PauseMenu />}
      {screen === 'ended' && <Ended />}
      {lost && <div className="lost" role="alert">The graphics driver restarted. Waiting for it to come back…</div>}
    </main>
  );
}
