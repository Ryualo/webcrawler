import { useEffect, useState } from 'react';
import { keyName } from '../hooks/useKeys';
import { useQuality } from '../hooks/useQuality';
import { useSettings } from '../settings/settings';
import { useUi } from '../stores/ui';
import { voice } from '../voice/controller';
import { useVoice } from '../voice/store';
import { Button, Choice, Dialog, Slider, Toggle } from './kit';

const Group = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="border-t border-rust pt-4 pb-5 first:border-0 first:pt-0">
    <h3 className="mb-2 font-title text-xl">{title}</h3>
    {children}
  </section>
);

function KeyBinding() {
  const { pttKey, set } = useSettings();
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const on = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code !== 'Escape') set({ pttKey: e.code });
      setWaiting(false);
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, [waiting, set]);
  return (
    <div className="flex min-h-11 items-center justify-between gap-4 py-1.5">
      <span>Push-to-talk key</span>
      <Button onClick={() => setWaiting(true)} aria-live="polite">{waiting ? 'Press a key' : keyName(pttKey)}</Button>
    </div>
  );
}

function Devices() {
  const { micId, set } = useSettings();
  const { devices, permission } = useVoice();
  if (permission !== 'granted')
    return (
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-1.5">
        <span>Microphone</span>
        <Button onClick={() => void voice.prepare()} disabled={permission === 'asking'}>{permission === 'asking' ? 'Waiting for permission' : 'Allow microphone'}</Button>
      </div>
    );
  return (
    <label className="grid gap-1.5 py-1.5">
      Microphone
      <select className="field" value={devices.some((d) => d.id === micId) ? micId : ''} onChange={(e) => set({ micId: e.target.value })}>
        <option value="">System default</option>
        {devices.filter((d) => d.id && d.id !== 'default').map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
      </select>
    </label>
  );
}

export function SettingsPanel() {
  const s = useSettings();
  const { set } = s;
  const open = useUi((u) => u.open);
  const q = useQuality();
  return (
    <Dialog title="Settings" wide onClose={() => open(null)}>
      <Group title="Graphics">
        <Choice
          label="Quality" hideLabel value={s.graphics} onChange={(graphics) => set({ graphics })}
          options={[{ id: 'auto', label: 'Auto' }, { id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }, { id: 'ultra', label: 'Ultra' }]}
        />
        <p className="mt-2 text-sm text-ash">
          {s.graphics === 'auto' ? `Auto is using ${q.preset}. It lowers itself if the game runs slowly.` : 'Resolution still adapts if the game runs slowly.'} Voice is not affected.
        </p>
      </Group>
      <Group title="Audio">
        <Slider label="Master" value={s.master} onChange={(master) => set({ master })} />
        <Slider label="Music" value={s.music} onChange={(music) => set({ music })} />
        <Slider label="Effects" value={s.effects} onChange={(effects) => set({ effects })} />
        <Slider label="Voice" value={s.voice} onChange={(v) => set({ voice: v })} />
        <Toggle label="Mute everything" checked={s.muted} onChange={(muted) => set({ muted })} />
      </Group>
      <Group title="Voice chat">
        <Toggle label="Voice chat" checked={s.voiceEnabled} onChange={(voiceEnabled) => set({ voiceEnabled })} />
        {s.voiceEnabled && (
          <>
            <div className="py-1.5">
              <Choice label="Microphone mode" value={s.voiceMode} onChange={(voiceMode) => set({ voiceMode })} options={[{ id: 'ptt', label: 'Push to talk' }, { id: 'open', label: 'Open microphone' }]} />
              {s.voiceMode === 'open' && <p className="mt-2 text-sm text-ash">The microphone stays off until you switch it on in the room. You switch it on again each time.</p>}
            </div>
            <Devices />
            <Toggle label="Spatial voice" hint="The other player is heard from across the table." checked={s.spatial} onChange={(spatial) => set({ spatial })} />
            <Toggle label="Room echo on voice" checked={s.reverb} onChange={(reverb) => set({ reverb })} />
          </>
        )}
      </Group>
      <Group title="Controls">
        <Slider label="Mouse sensitivity" value={s.mouse} min={0.2} max={2.5} onChange={(mouse) => set({ mouse })} />
        <Slider label="Touch sensitivity" value={s.touch} min={0.2} max={2.5} onChange={(touch) => set({ touch })} />
        <Toggle label="Invert vertical look" checked={s.invertY} onChange={(invertY) => set({ invertY })} />
        <KeyBinding />
      </Group>
      <Group title="Comfort and accessibility">
        <Toggle label="Reduced motion" hint="Stops breathing, sway, flicker of flames and screen animation." checked={s.reducedMotion} onChange={(reducedMotion) => set({ reducedMotion })} />
        <Toggle label="Camera effects" hint="Zoom and recoil at tense moments." checked={s.cameraEffects} disabled={s.reducedMotion} onChange={(cameraEffects) => set({ cameraEffects })} />
        <Toggle label="Visual distortion" hint="Warping at the edges of the picture." checked={s.distortion} disabled={s.reducedMotion} onChange={(distortion) => set({ distortion })} />
        <Toggle label="Sound captions" checked={s.subtitles} onChange={(subtitles) => set({ subtitles })} />
        <Toggle label="High contrast" checked={s.highContrast} onChange={(highContrast) => set({ highContrast })} />
      </Group>
      <Button onClick={s.reset}>Restore defaults</Button>
    </Dialog>
  );
}
