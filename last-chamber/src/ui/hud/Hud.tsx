import { useEffect, useState } from 'react';
import { useNow } from '../../hooks/useNow';
import { latency } from '../../networking/clock';
import { useSettings } from '../../settings/settings';
import { useGame, useMe, usePeer, usePhase } from '../../stores/game';
import { useUi } from '../../stores/ui';
import { Icon } from '../icons';
import { Button } from '../kit';
import { Actions } from './Actions';
import { ChatPanel, ChatPreview, ChatToggle } from './Chat';
import { EndScreen, Entering, LeaveDialogButton, Paused, RulesSequence } from './Moments';
import { PlayerStatus, TurnPanel, useActive } from './Status';
import { PeerSpeaking, VoiceButton } from './Voice';

function Fullscreen() {
  const [on, set] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const f = () => set(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', f);
    return () => document.removeEventListener('fullscreenchange', f);
  }, []);
  // iPhone Safari has no page fullscreen.
  if (!document.fullscreenEnabled) return null;
  return (
    <Button className="btn-icon" aria-label={on ? 'Leave fullscreen' : 'Fullscreen'} onClick={() => void (on ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}>
      <Icon name="full" />
    </Button>
  );
}

function Ping() {
  useNow(3_000);
  const ms = latency();
  if (ms === null || ms < 180) return null;
  return <span className="shade num text-sm text-ash">Slow connection, {Math.round(ms)} ms</span>;
}

export function Toolbar() {
  const { muted, set } = useSettings();
  const open = useUi((s) => s.open);
  return (
    <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5">
      <Button className="btn-icon" aria-label={muted ? 'Unmute sound' : 'Mute sound'} aria-pressed={muted} onClick={() => set({ muted: !muted })}><Icon name={muted ? 'soundOff' : 'sound'} /></Button>
      <Fullscreen />
      <Button className="btn-icon" aria-label="Settings" onClick={() => open('settings')}><Icon name="gear" /></Button>
      <LeaveDialogButton><Icon name="leave" /></LeaveDialogButton>
    </div>
  );
}

/** Voice and chat, in the corner under the right thumb. */
export function Comms() {
  const chatOpen = useUi((s) => s.chatOpen);
  return (
    <div className="flex min-w-0 flex-col items-end gap-2">
      {chatOpen ? <ChatPanel /> : <ChatPreview />}
      <div className="pointer-events-auto flex items-end gap-2">
        <ChatToggle />
        <VoiceButton />
      </div>
    </div>
  );
}

function LookHint() {
  const locked = useUi((s) => s.locked);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setGone(true), 9_000);
    return () => clearTimeout(t);
  }, []);
  if (gone && !locked) return null;
  return <p className="shade hidden text-sm text-ash wide:block touch:hidden">{locked ? 'Press Escape for the pointer' : 'Click the room to look around'}</p>;
}

/** Everything drawn over the first-person view. The middle of the screen stays empty. */
export function Hud() {
  const phase = usePhase();
  const me = useMe();
  const peer = usePeer();
  const active = useActive();
  const chatOpen = useUi((s) => s.chatOpen);
  const paused = useGame((s) => !!s.room!.paused);
  const quiet = phase === 'entering' || phase === 'finale' || phase === 'over' || phase === 'rules';
  return (
    <div className="hud safe pointer-events-none absolute inset-0" data-phase={phase} data-chat={chatOpen}>
      <div className="hud-peer flex flex-col gap-1.5">
        {!quiet && <PlayerStatus who={peer} active={active.peer} />}
        <PeerSpeaking />
      </div>
      <div className="hud-turn">{!quiet && <TurnPanel />}</div>
      <div className="hud-tools flex flex-col items-end gap-1"><Toolbar /><Ping /></div>
      <div className="hud-mid">
        {paused ? <Paused /> : phase === 'rules' ? <RulesSequence /> : phase === 'entering' || phase === 'finale' ? <Entering /> : phase === 'over' ? <EndScreen /> : null}
      </div>
      <div className="hud-me">{!quiet && <PlayerStatus who={me} you active={active.me} />}<LookHint /></div>
      <div className="hud-act">{!paused && <Actions />}</div>
      <div className="hud-comms"><Comms /></div>
    </div>
  );
}
