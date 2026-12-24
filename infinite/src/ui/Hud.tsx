import { useStore } from '../state/store';
import { game } from './game';
import { duration } from './Panels';

export function Hud() {
  const s = useStore();
  if (s.screen === 'paused') return s.settings.monitor && s.perf ? <Monitor /> : null;
  return (
    <div className="hud">
      {!s.journal && !s.reading && <div className={`reticle${s.prompt ? ' on' : ''}`} />}
      {s.prompt && !s.journal && !s.reading && <p className="prompt"><kbd>E</kbd> {s.prompt.verb}<span>{s.prompt.title}</span></p>}
      {s.seated && !s.reading && <p className="prompt"><kbd>E</kbd> Stand</p>}
      {s.settings.clock && !s.journal && <div className="clock">{s.clock}</div>}
      {s.region && <div className="region" key={s.regionAt}>{s.region}</div>}
      <div className="notices" aria-live="polite">{s.notice && <p key={s.notice.id}><small>{s.notice.label}</small>{s.notice.text}</p>}</div>
      {s.hint && !s.journal && !s.reading && <p className="hint"><kbd>W A S D</kbd> walk <kbd>Shift</kbd> run <kbd>E</kbd> interact <kbd>J</kbd> journal</p>}
      {!s.locked && <p className="unlocked">{s.fallback ? 'Hold the mouse button and drag to look around' : 'Click to look around'}</p>}
      {s.reading && <Reader />}
      {s.journal && <Journal />}
      {s.settings.monitor && s.perf && <Monitor />}
    </div>
  );
}

function Reader() {
  const r = useStore((s) => s.reading)!;
  return (
    <div className={`reader ${r.style}`} role="dialog" aria-label={r.title}>
      {r.style === 'photo' && <figure>{r.image ? <img src={r.image} alt="A photograph of a place you have been" /> : <span className="blank" />}</figure>}
      {r.style !== 'photo' && <h2>{r.title}</h2>}
      <p>{r.text}</p>
      <small><kbd>E</kbd> or walk on</small>
    </div>
  );
}

function Journal() {
  const j = useStore((s) => s.journal)!;
  return (
    <div className="journal" role="dialog" aria-label="Journal">
      <header>
        <h2>Journal</h2>
        <p>{duration(j.play)} · {j.distance > 1000 ? `${(j.distance / 1000).toFixed(1)} km` : `${Math.round(j.distance)} m`} walked</p>
        <button type="button" className="back" onClick={() => game().toggleJournal()}>Close <kbd>J</kbd></button>
      </header>
      <div className="cols">
        <section>
          <h3>Places</h3>
          {!j.places.length && <p className="help">Nothing with a name yet.</p>}
          <ul className="places">{j.places.slice(0, 60).map((p) => <li key={p.id}>{p.thumb ? <img src={p.thumb} alt="" /> : <span className="blank" />}<span>{p.name}{p.visits > 1 && <small>{p.visits} visits</small>}</span></li>)}</ul>
        </section>
        <section>
          <h3>Things</h3>
          {!j.found.length && <p className="help">Look closely at what has been left behind.</p>}
          <ul className="things">{j.found.slice(0, 80).map((f) => <li key={f.id}><strong>{f.title}</strong><p>{f.text}</p><small>{f.place}</small></li>)}</ul>
        </section>
      </div>
    </div>
  );
}

function Monitor() {
  const p = useStore((s) => s.perf)!;
  const rows: [string, string][] = [
    ['frame', `${p.ms.toFixed(1)} ms, ${p.fps.toFixed(0)} fps, worst ${p.worst.toFixed(0)} ms`], ['preset', `${p.preset}, ${p.width}×${p.height} (${Math.round(p.scale * 100)}%)`],
    ['draws', `${p.calls}, ${(p.triangles / 1000).toFixed(0)}k triangles`], ['memory', `${p.geometries} geometries, ${p.textures} textures${p.heap ? `, ${p.heap.toFixed(0)} MB heap` : ''}`],
    ['world', `${p.chunks} chunks, ${p.pending} queued, ${p.workers ? 'workers' : 'main thread'}`], ['state', p.level],
  ];
  return <dl className="monitor">{rows.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>;
}
