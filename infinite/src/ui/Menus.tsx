import { set, useStore } from '../state/store';
import { Item } from './controls';
import { game } from './game';
import { AudioPanel, CreditsPanel, duration, SettingsPanel, WorldPanel } from './Panels';

export function MainMenu() {
  const panel = useStore((s) => s.panel), saves = useStore((s) => s.saves), seed = useStore((s) => s.next.seedText), error = useStore((s) => s.error);
  const last = saves[0];
  return (
    <div className="menu">
      <div className="menu-main" inert={panel !== 'none'}>
        <h1>INFINITE</h1>
        <nav aria-label="Main menu">
          <Item autoFocus onClick={() => void game().enterWorld()} note={seed}>Enter world</Item>
          <Item disabled={!last} onClick={() => void game().continueWorld()} note={last ? `${last.place}, ${duration(last.play)}` : 'No saved world yet'}>Continue</Item>
          <Item onClick={() => set({ panel: 'world' })}>World settings</Item>
          <Item onClick={() => set({ panel: 'audio' })}>Audio settings</Item>
          <Item onClick={() => set({ panel: 'settings' })}>Graphics and controls</Item>
          <Item onClick={() => set({ panel: 'credits' })}>Credits</Item>
        </nav>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
      {panel === 'world' && <WorldPanel />}
      {panel === 'audio' && <AudioPanel />}
      {panel === 'settings' && <SettingsPanel />}
      {panel === 'credits' && <CreditsPanel />}
    </div>
  );
}

export function PauseMenu() {
  const panel = useStore((s) => s.panel), region = useStore((s) => s.region), error = useStore((s) => s.error);
  return (
    <div className="menu pause">
      <div className="menu-main" inert={panel !== 'none'}>
        <h2 className="paused">{region || 'Paused'}</h2>
        <nav aria-label="Pause menu">
          <Item autoFocus onClick={() => game().resume()}>Resume</Item>
          <Item onClick={() => set({ panel: 'settings' })}>Settings</Item>
          <Item onClick={() => void game().exit(false)}>Save and exit</Item>
          <Item onClick={() => void game().exit()}>Return to main menu</Item>
        </nav>
        <p className={error ? 'error' : 'help'} role="status">{error || 'Your world is saved whenever you pause.'}</p>
        <Keys />
      </div>
      {panel === 'settings' && <SettingsPanel />}
    </div>
  );
}

export function Ended() {
  const error = useStore((s) => s.error), last = useStore((s) => s.saves[0]);
  return (
    <div className="menu">
      <div className="menu-main">
        <h2 className="paused">{error || 'Your world is saved.'}</h2>
        <nav aria-label="After leaving">
          <Item autoFocus onClick={() => set({ screen: 'menu' })}>Return to main menu</Item>
          {last && <Item onClick={() => void game().continueWorld()} note={last.place}>Continue</Item>}
        </nav>
        {!error && <p className="help">You can close this tab.</p>}
      </div>
    </div>
  );
}

function Keys() {
  const k: [string, string][] = [['W A S D', 'walk'], ['Shift', 'run'], ['Space', 'jump'], ['E', 'interact'], ['J', 'journal'], ['Esc or P', 'pause'], ['F3', 'performance monitor']];
  return <dl className="keys">{k.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>;
}

export function Loading() {
  const p = useStore((s) => s.progress), boot = useStore((s) => s.screen === 'boot');
  return (
    <div className="loading" role="status" aria-label={`Loading, ${Math.round(p * 100)} percent`}>
      {boot && <h1>INFINITE</h1>}
      <div className="bar"><i style={{ transform: `scaleX(${p})` }} /></div>
    </div>
  );
}

export function Unsupported() {
  const error = useStore((s) => s.error);
  return (
    <div className="unsupported">
      <h1>INFINITE</h1>
      <p>This browser cannot draw the world. The game needs WebGL 2, which current versions of Chrome, Edge, Firefox and Safari provide.</p>
      <ul>
        <li>Update the browser, or try another one.</li>
        <li>Check that hardware acceleration is switched on in the browser’s settings.</li>
        <li>Update the graphics driver if the computer is an older one.</li>
      </ul>
      {error && <p className="help">Reported by the browser: {error}</p>}
      <button type="button" className="back" onClick={() => location.reload()}>Try again</button>
    </div>
  );
}
