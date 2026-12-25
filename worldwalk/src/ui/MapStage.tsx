import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { loadGazetteer } from '@/app/services';
import { bboxSize, formatDistance } from '@/core/geo';
import type { BBox, LonLat } from '@/core/types';
import type { Gazetteer } from '@/data/geocoding';
import { candidateLabels, placeLabels, type Label } from '@/map/labels';
import { MAX_AREA_M2 } from '@/app/controller';
import { useApp, useAppState } from './context';
import { Button } from './kit';

/** The map and everything drawn over it. Overlays are projected here, so they look the same on every map engine. */
export function MapStage() {
  const app = useApp();
  const host = useRef<HTMLDivElement>(null);
  const { ready, view } = useAppState((s) => ({ ready: s.mapReady, view: s.view }));
  useEffect(() => {
    void app.mountMap(host.current!);
    return () => app.unmountMap();
  }, [app]);
  return (
    <div className="stage" hidden={view !== 'map'} data-testid="map-stage" data-ready={ready}>
      <div className="map-root" ref={host} />
      {ready && view === 'map' && (
        <>
          <Labels />
          <Marks />
          <RectangleTool />
        </>
      )}
      {!ready && view === 'map' && <p className="stage-wait">Starting the map…</p>}
    </div>
  );
}

function Labels() {
  const app = useApp();
  const on = useAppState((s) => s.settings.labels && s.settings.basemap !== 'streets');
  const ref = useRef<HTMLDivElement>(null);
  const [names, setNames] = useState<Gazetteer | null>(null);
  useEffect(() => {
    let live = true;
    if (on && !names) loadGazetteer().then((g) => live && setNames(g), () => undefined);
    return () => void (live = false);
  }, [on, names]);
  useEffect(() => {
    const root = ref.current;
    if (!names || !on || !root) return;
    let shown: { label: Label; el: HTMLElement }[] = [];
    let chosenAt = 0;
    let timer = 0;
    const choose = () => {
      chosenAt = performance.now();
      const s = app.state.map;
      if (!s) return;
      const placed = placeLabels(candidateLabels(names, s), app.project, root.clientWidth, root.clientHeight);
      const old = new Map(shown.map((x) => [x.label.text + x.label.at, x.el]));
      shown = placed.map(({ label }) => {
        const key = label.text + label.at;
        let el = old.get(key);
        if (el) old.delete(key);
        else {
          el = document.createElement('span');
          el.textContent = label.text;
          root.append(el);
        }
        el.className = `map-label ${label.kind}`;
        return { label, el };
      });
      for (const el of old.values()) el.remove();
      move();
    };
    const move = () => {
      for (const { label, el } of shown) {
        const p = app.project(label.at);
        el.style.visibility = p ? 'visible' : 'hidden';
        if (p) el.style.transform = `translate(${p[0].toFixed(1)}px, ${p[1].toFixed(1)}px) translate(-50%, -50%)`;
      }
    };
    const update = () => {
      move();
      clearTimeout(timer);
      if (performance.now() - chosenAt > 350) choose();
      else timer = window.setTimeout(choose, 200);
    };
    const stop = app.onMapRender(update);
    choose();
    return () => {
      stop();
      clearTimeout(timer);
      root.replaceChildren();
    };
  }, [app, names, on]);
  return <div className="map-labels" ref={ref} aria-hidden />;
}

const corners = ([w, s, e, n]: BBox): LonLat[] => [[w, s], [e, s], [e, n], [w, n]];

/** The pin and the chosen rectangle. */
function Marks() {
  const app = useApp();
  const { pin, rectangle } = useAppState((s) => ({ pin: s.pin, rectangle: s.rectangle }));
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const draw = () => {
      const root = svg.current;
      if (!root) return;
      const p = pin && app.project(pin);
      const g = root.querySelector<SVGGElement>('.pin')!;
      g.style.display = p ? '' : 'none';
      if (p) g.setAttribute('transform', `translate(${p[0]} ${p[1]})`);
      const pts = rectangle ? corners(rectangle).map(app.project) : [];
      root.querySelector('.area')!.setAttribute('points', pts.length && pts.every(Boolean) ? pts.map((q) => q!.join()).join(' ') : '');
    };
    draw();
    return app.onMapRender(draw);
  }, [app, pin, rectangle]);
  return (
    <svg className="map-marks" ref={svg} aria-hidden>
      <polygon className="area" />
      <g className="pin">
        <circle r="13" />
        <circle r="3" className="dot" />
        <path d="M0-22V-13M0 13V22M-22 0H-13M13 0H22" />
      </g>
    </svg>
  );
}

function RectangleTool() {
  const app = useApp();
  const active = useAppState((s) => s.tool === 'rectangle');
  const [draft, setDraft] = useState<{ a: LonLat; b: LonLat; from: [number, number] } | null>(null);
  useEffect(() => {
    if (!active) return setDraft(null);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && app.setTool('none');
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [active, app]);
  if (!active) return null;
  const at = (e: PointerEvent): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const box = draft && ([Math.min(draft.a[0], draft.b[0]), Math.min(draft.a[1], draft.b[1]), Math.max(draft.a[0], draft.b[0]), Math.max(draft.a[1], draft.b[1])] as BBox);
  const size = box && bboxSize(box);
  const points = box && corners(box).map(app.project);
  const wholeView = () => {
    const s = app.state.map;
    if (!s?.bbox) return app.notify('info', 'Zoom in closer first.');
    // The horizon stretches tilted views, so take a square around the centre instead.
    const half = Math.min(700, (s.metresPerPixel * Math.min(window.innerWidth, window.innerHeight)) / 2.6);
    const dy = half / 111_320;
    const dx = dy / Math.cos((s.centre[1] * Math.PI) / 180);
    app.setRectangle([s.centre[0] - dx, s.centre[1] - dy, s.centre[0] + dx, s.centre[1] + dy]);
  };
  return (
    <>
      <div
        className="rectangle-tool"
        data-testid="rectangle-tool"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const p = at(e);
          const geo = app.unproject(...p);
          if (geo) setDraft({ a: geo, b: geo, from: p });
        }}
        onPointerMove={(e) => {
          if (!draft) return;
          const geo = app.unproject(...at(e));
          if (geo) setDraft({ ...draft, b: geo });
        }}
        onPointerUp={(e) => {
          if (!draft || !box) return;
          const p = at(e);
          setDraft(null);
          if (Math.hypot(p[0] - draft.from[0], p[1] - draft.from[1]) > 12) app.setRectangle(box);
        }}
      >
        {points?.every(Boolean) && (
          <svg aria-hidden>
            <polygon className={size!.areaM2 > MAX_AREA_M2 ? 'too-large' : ''} points={points.map((q) => q!.join()).join(' ')} />
            <text x={points[2]![0] + 10} y={points[2]![1] + 4}>
              {formatDistance(size!.width)} × {formatDistance(size!.height)}
            </text>
          </svg>
        )}
      </div>
      <div className="tool-hint" role="status">
        <span>Drag across the buildings you want.</span>
        <Button onClick={wholeView}>Use centre of view</Button>
        <Button tone="quiet" onClick={() => app.setTool('none')}>
          Cancel
        </Button>
      </div>
    </>
  );
}
