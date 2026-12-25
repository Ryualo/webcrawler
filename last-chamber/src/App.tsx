import { useEffect } from 'react';
import { type RoomView, isCode, normalizeCode } from '../shared/protocol';
import { audio } from './audio/engine';
import { director } from './audio/director';
import { connection } from './networking/connection';
import { startPose } from './networking/pose';
import { tabSession } from './networking/session';
import { perf } from './scenes/Performance';
import { Stage } from './scenes/Stage';
import { useView, useViewDirector } from './scenes/view';
import { probeWebGL } from './settings/quality';
import { useSettings } from './settings/settings';
import { useGame } from './stores/game';
import { live } from './stores/live';
import { useUi } from './stores/ui';
import { Comms, Hud, Toolbar } from './ui/hud/Hud';
import { usePushToTalk } from './ui/hud/Voice';
import { Button } from './ui/kit';
import { Lobby } from './ui/Lobby';
import { Enter } from './ui/menu/Enter';
import { History } from './ui/menu/History';
import { HowTo } from './ui/menu/HowTo';
import { MainMenu } from './ui/menu/MainMenu';
import { SettingsPanel } from './ui/SettingsPanel';
import { voice } from './voice/controller';

declare global {
  interface Window {
    /** Read-only diagnostics: call quality, frame rate, GPU memory. Also what the browser tests measure. */
    lastChamber?: { voice: () => ReturnType<typeof voice.debug>; perf: typeof perf; view: () => { yaw: number; pitch: number; peerYaw: number }; room: () => RoomView | null };
  }
}

let started = false;
/** Wires the systems together once, then puts the player where they were: seat, invitation, or menu. */
function boot() {
  if (started) return;
  started = true;
  voice.init();
  window.lastChamber = { voice: () => voice.debug(), perf, view: () => ({ yaw: live.yaw, pitch: live.pitch, peerYaw: live.peerYaw }), room: () => useGame.getState().room };
  director.start();
  const wake = () => audio.unlock();
  window.addEventListener('pointerup', wake, { once: true });
  window.addEventListener('keydown', wake, { once: true });

  const invited = normalizeCode(new URLSearchParams(location.search).get('room') ?? '');
  if (location.search) history.replaceState(null, '', location.pathname);
  const seat = tabSession();
  if (seat && (!isCode(invited) || invited === seat.code)) connection.start(seat);
  else if (isCode(invited)) useUi.setState({ panel: 'join', joinCode: invited });
}

function Room() {
  usePushToTalk();
  const view = useView((s) => s.view);
  const phase = useGame((s) => s.room!.game.phase);
  useEffect(() => startPose(), []);
  if (phase !== 'lobby') return view === 'seat' && <Hud />;
  return (
    <>
      <Lobby />
      <div className="safe pointer-events-none absolute inset-0 flex flex-col items-end gap-2 wide:justify-between short:justify-between">
        <Toolbar />
        <Comms />
      </div>
    </>
  );
}

function ConnectionNotice() {
  const { connection: c, closedReason, room } = useGame();
  if (c === 'closed')
    return (
      <div className="absolute inset-0 z-20 grid place-items-center bg-black/80 p-4">
        <section className="rise plate w-full max-w-sm p-5" role="alertdialog" aria-label="Disconnected">
          <h2 className="font-title text-2xl">You are outside</h2>
          <p className="mt-1">{closedReason}</p>
          <Button kind="main" className="mt-4 w-full" onClick={() => useGame.setState({ connection: 'idle', closedReason: null })}>Back to the menu</Button>
        </section>
      </div>
    );
  if (c === 'reconnecting' || (c === 'connecting' && !room))
    return (
      <div className="pointer-events-none absolute inset-x-0 top-1/3 z-20 grid place-items-center p-4">
        <p className="fade plate pointer-events-auto px-5 py-3" role="status" data-testid="connecting">
          {c === 'connecting' ? 'Finding your chair' : 'Connection lost. Finding your chair again.'}
          {!room && <Button kind="bare" className="ml-3" onClick={() => connection.leave()}>Cancel</Button>}
        </p>
      </div>
    );
  return null;
}

function Captions() {
  const on = useSettings((s) => s.subtitles);
  const captions = useUi((s) => s.captions);
  if (!on || !captions.length) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[27%] z-10 flex flex-col items-center gap-1" aria-live="polite">
      {captions.map((c) => <p key={c.id} className="fade bg-black/80 px-2.5 py-0.5">[{c.text}]</p>)}
    </div>
  );
}

export function App() {
  useEffect(boot, []);
  useViewDirector();
  const { panel, toast } = useUi();
  const { reducedMotion, highContrast } = useSettings();
  const inRoom = useGame((s) => !!s.room);
  const idle = useGame((s) => s.connection === 'idle');
  const { veil, loaded } = useView();
  const gl = probeWebGL();
  useEffect(() => {
    // Dialogs live in the browser's top layer, outside .app, and need the same classes.
    document.documentElement.classList.toggle('calm', reducedMotion);
    document.documentElement.classList.toggle('contrast', highContrast);
  }, [reducedMotion, highContrast]);

  if (!gl.ok)
    return (
      <div className="app safe grid place-items-center overflow-y-auto">
        <main className="max-w-md">
          <h1 className="font-title text-5xl">LAST CHAMBER</h1>
          <p className="mt-4">This browser cannot draw the room. The game needs WebGL 2, which is either missing or switched off here.</p>
          <p className="mt-2 text-ash">Update the browser, switch on hardware acceleration in its settings, or open the game in a current version of Chrome, Edge, Firefox or Safari.</p>
        </main>
      </div>
    );
  return (
    <div className="app" data-testid="app" data-ready={loaded}>
      <Stage />
      <div className="veil" data-on={veil} />
      {!loaded && <p className="shade pointer-events-none absolute inset-x-0 bottom-[8dvh] z-10 text-center text-ash wide:right-[6vw] wide:text-right" role="status">Lighting the lamp</p>}
      {inRoom ? <Room /> : idle && <MainMenu />}
      <Captions />
      <ConnectionNotice />
      {(panel === 'create' || panel === 'join') && !inRoom && <Enter key={panel} mode={panel} />}
      {panel === 'howto' && <HowTo />}
      {panel === 'settings' && <SettingsPanel />}
      {panel === 'history' && <History />}
      {toast && <p role="status" className="rise plate absolute top-16 left-1/2 z-30 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 px-4 py-2.5 text-center">{toast}</p>}
    </div>
  );
}
