import { useEffect, useState } from 'react';
import { randomSeedText } from '../save/saves';
import { set, useStore } from '../state/store';
import { Choice, Panel, Slider, Toggle } from './controls';
import { game } from './game';

const close = () => set({ panel: 'none' });
const pct = (v: number) => `${Math.round(v * 100)}%`;
export const duration = (s: number) => (s < 60 ? 'under a minute' : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`);
const NAMES = { low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' } as const;

function Fullscreen() {
  const [on, setOn] = useState(!!document.fullscreenElement);
  useEffect(() => {
    const f = () => setOn(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', f);
    return () => document.removeEventListener('fullscreenchange', f);
  }, []);
  if (!document.fullscreenEnabled) return <p className="help">Fullscreen is not available in this window.</p>;
  return <Toggle label="Fullscreen" value={on} onChange={(v) => { if (v) document.documentElement.requestFullscreen().catch(() => {}); else if (document.fullscreenElement) void document.exitFullscreen(); }} />;
}

export function SettingsPanel() {
  const s = useStore((q) => q.settings), preset = useStore((q) => q.preset), caps = useStore((q) => q.caps);
  const u = game().update.bind(game());
  return (
    <Panel title="Settings" onClose={close}>
      <h3>Picture</h3>
      <Choice label="Graphics" value={s.graphics} options={[['auto', 'Auto'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']]} onChange={(graphics) => u({ graphics })} />
      <p className="help">{s.graphics === 'auto' ? `Now using ${NAMES[preset]}. Changes by itself if frames are slow.` : 'Fixed. Choose Auto to let the game decide.'}{caps?.software ? ' This browser is drawing without a graphics card, so expect low frame rates.' : ''}</p>
      <Slider label="Resolution scale" value={s.resolution} min={0.5} max={1.5} step={0.05} format={pct} onChange={(resolution) => u({ resolution })} />
      <Toggle label="Adaptive resolution" value={s.adaptive} onChange={(adaptive) => u({ adaptive })} />
      <Slider label="Field of view" value={s.fov} min={55} max={100} step={1} format={(v) => `${v}°`} onChange={(fov) => u({ fov })} />
      <Fullscreen />
      <h3>Movement</h3>
      <Slider label="Mouse sensitivity" value={s.sensitivity} min={0.2} max={3} step={0.05} format={(v) => v.toFixed(2)} onChange={(sensitivity) => u({ sensitivity })} />
      <Slider label="Walking speed" value={s.speed} min={0.7} max={1.6} step={0.05} format={pct} onChange={(speed) => u({ speed })} />
      <Toggle label="Head movement" value={s.headBob} onChange={(headBob) => u({ headBob })} />
      <h3>Sound</h3>
      <Volumes />
      <h3>On screen</h3>
      <Toggle label="Discovery notices" value={s.notifications} onChange={(notifications) => u({ notifications })} />
      <Toggle label="Clock" value={s.clock} onChange={(clock) => u({ clock })} />
      <Toggle label="Performance monitor" value={s.monitor} onChange={(monitor) => u({ monitor })} />
    </Panel>
  );
}

function Volumes() {
  const s = useStore((q) => q.settings);
  return (
    <>
      <Slider label="Master volume" value={s.master} min={0} max={1} step={0.01} format={pct} onChange={(master) => game().update({ master })} />
      <Slider label="Ambient volume" value={s.ambient} min={0} max={1} step={0.01} format={pct} onChange={(ambient) => game().update({ ambient })} />
    </>
  );
}

export function AudioPanel() {
  return (
    <Panel title="Audio" onClose={close}>
      <Volumes />
      <p className="help">Ambient covers wind, water and rooms. Footsteps, doors and objects follow the master volume only. Headphones help: sounds have a direction.</p>
    </Panel>
  );
}

export function WorldPanel() {
  const next = useStore((q) => q.next), saves = useStore((q) => q.saves), persistent = useStore((q) => q.persistent);
  const [seed, setSeed] = useState(next.seedText), [asking, setAsking] = useState('');
  const g = game(), changed = seed.trim() !== next.seedText && seed.trim() !== '';
  return (
    <Panel title="World" onClose={() => { if (changed) void g.previewNext({ ...next, seedText: seed.trim() }); close(); }}>
      <h3>New world</h3>
      <form className="row seed" onSubmit={(e) => { e.preventDefault(); if (seed.trim()) void g.previewNext({ ...next, seedText: seed.trim() }); }}>
        <label htmlFor="seed">Seed</label>
        <input id="seed" type="text" value={seed} maxLength={40} spellCheck={false} autoComplete="off" onChange={(e) => setSeed(e.target.value)} />
        <div className="options">
          <button type="button" onClick={() => { const t = randomSeedText(); setSeed(t); void g.previewNext({ ...next, seedText: t }); }}>Another</button>
          <button type="submit" disabled={!changed}>Show</button>
        </div>
      </form>
      <Choice label="Restlessness" value={next.temper} options={[['faint', 'Faint'], ['natural', 'Natural'], ['restless', 'Restless']]} onChange={(temper) => void g.previewNext({ ...next, temper })} />
      <Choice label="Time" value={next.timeFlows ? 'flows' : 'held'} options={[['flows', 'Passes'], ['held', 'Held at 16:36']]} onChange={(v) => void g.previewNext({ ...next, timeFlows: v === 'flows' })} />
      <p className="help">The same seed always lays out the same world. What it does afterwards depends on you. Starting a new world never touches a saved one.</p>
      <h3>Saved worlds</h3>
      {!persistent && <p className="help warn">This browser is not letting the game store data. Worlds will be lost when the tab closes.</p>}
      {saves.length === 0 && <p className="help">None yet. Worlds are saved as you walk.</p>}
      <ul className="worlds">
        {saves.map((s) => (
          <li key={s.id}>
            {s.thumb ? <img src={s.thumb} alt="" /> : <span className="blank" />}
            <div><strong>{s.place}</strong><small>{s.seedText} · {duration(s.play)} · {s.places} {s.places === 1 ? 'place' : 'places'}</small></div>
            <div className="options">
              {asking === s.id ? (
                <><button type="button" className="danger" onClick={() => { setAsking(''); void g.removeSave(s.id); }}>Delete it</button><button type="button" onClick={() => setAsking('')}>Keep</button></>
              ) : (
                <><button type="button" onClick={() => void g.continueWorld(s.id)}>Continue</button><button type="button" onClick={() => setAsking(s.id)}>Delete</button></>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function CreditsPanel() {
  return (
    <Panel title="Credits" onClose={close}>
      <p className="prose">Everything you see and hear is made on your own machine as you walk. The buildings, trees, surfaces and sounds are computed from the seed. There are no image, model or audio files in the game.</p>
      <dl>
        <dt>Rendering</dt><dd>three.js</dd>
        <dt>Interface</dt><dd>React, Zustand</dd>
        <dt>Typefaces</dt><dd>Jost by Owen Earl, Cormorant Garamond by Christian Thalmann, both under the SIL Open Font License</dd>
        <dt>Sound</dt><dd>Web Audio synthesis</dd>
      </dl>
      <p className="prose">Your worlds are stored only in this browser. Nothing is sent anywhere.</p>
    </Panel>
  );
}
