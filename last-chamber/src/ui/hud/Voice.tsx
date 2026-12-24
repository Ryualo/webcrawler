import { useEffect, useState } from 'react';
import { keyName, typing } from '../../hooks/useKeys';
import { useSettings } from '../../settings/settings';
import { useGame, usePeer } from '../../stores/game';
import { live } from '../../stores/live';
import { voice } from '../../voice/controller';
import { LINK_TEXT, linked, useVoice } from '../../voice/store';
import { Icon } from '../icons';

/** The talk key works everywhere in a room, except while typing. */
export function usePushToTalk() {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== useSettings.getState().pttKey || typing(e) || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      if (!e.repeat) void voice.press();
    };
    const up = (e: KeyboardEvent) => e.code === useSettings.getState().pttKey && voice.release();
    // Losing focus while holding the key must never leave the microphone open.
    const drop = () => voice.release();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', drop);
    document.addEventListener('visibilitychange', drop);
    return () => {
      drop();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', drop);
      document.removeEventListener('visibilitychange', drop);
    };
  }, []);
}

function Meter({ mine }: { mine: boolean }) {
  const [v, set] = useState(0);
  useEffect(() => {
    const id = setInterval(() => set(Math.min(1, (mine ? live.myVoice : live.peerVoice) * 6)), 80);
    return () => clearInterval(id);
  }, [mine]);
  return (
    <span aria-hidden className="flex h-4 items-center gap-[2px]">
      {[0.5, 1, 0.7].map((k, i) => <i key={i} className="w-[3px] bg-current" style={{ height: `${Math.max(18, v * k * 100)}%` }} />)}
    </span>
  );
}

export function PeerSpeaking() {
  const { peerMic, peerTalking } = useGame();
  const peer = usePeer();
  if (!peer || peerMic === 'off') return null;
  return (
    <span className={`shade flex h-5 items-center gap-1.5 text-sm ${peerTalking ? 'text-wax' : 'text-ash'}`} data-testid="peer-voice" data-talking={peerTalking}>
      {peerTalking ? <><Meter mine={false} />Speaking</> : <><Icon name={peerMic === 'live' ? 'mic' : 'micOff'} size={15} />{peerMic === 'live' ? 'Microphone on' : 'Quiet'}</>}
    </span>
  );
}

export function VoiceButton() {
  const { voiceEnabled, voiceMode, pttKey } = useSettings();
  const { link, mic, permission } = useVoice();
  if (!voiceEnabled) return null;
  const on = mic === 'live';
  const ptt = voiceMode === 'ptt';
  const text = permission === 'asking' ? 'Allow the microphone' : on ? (ptt ? 'Talking' : 'Mute') : ptt ? 'Hold to talk' : 'Unmute';
  return (
    <div className="flex flex-col items-end gap-1">
      <span className={`shade text-sm ${linked(link) ? 'text-ash' : link === 'failed' ? 'text-blood' : 'text-ash'}`} data-testid="voice-link" data-link={link}>{LINK_TEXT[link]}</span>
      <button
        type="button"
        data-testid="talk"
        data-mic={mic}
        aria-pressed={on}
        className={`btn min-h-13 touch-none px-4 touch:min-h-16 touch:px-5 ${on ? 'border-wax! bg-wax! text-ink!' : ''}`}
        onPointerDown={(e) => {
          if (!ptt || e.button > 0) return;
          e.preventDefault();
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
          void voice.press();
        }}
        onPointerUp={() => ptt && voice.release()}
        onPointerCancel={() => ptt && voice.release()}
        onLostPointerCapture={() => ptt && voice.release()}
        onContextMenu={(e) => e.preventDefault()}
        onClick={() => !ptt && void voice.toggleOpen()}
        onKeyDown={(e) => ptt && (e.code === 'Space' || e.code === 'Enter') && !e.repeat && (e.preventDefault(), void voice.press())}
        onKeyUp={(e) => ptt && (e.code === 'Space' || e.code === 'Enter') && voice.release()}
      >
        {on ? <Meter mine /> : <Icon name="micOff" size={20} />}
        {text}
        {ptt && !on && <kbd className="font-sans text-xs font-normal text-ash touch:hidden">{keyName(pttKey)}</kbd>}
      </button>
    </div>
  );
}
