import { Box, DoorOpen, Download, ExternalLink, Footprints, Layers2, PencilRuler, RefreshCw, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { MAX_AREA_M2 } from '@/app/controller';
import { bboxCentre, bboxSize, formatDistance, formatLonLat } from '@/core/geo';
import { CATEGORIES, ROOF_SHAPES, type GeoBuilding, type Sourced } from '@/core/types';
import type { BuildingSpec } from '@/reconstruction/spec';
import type { MapSelection } from '@/app/store';
import { useApp, useAppState } from './context';
import { ElevationDrawing } from './ElevationDrawing';
import { BasisMark, Button, ClassBadge, Dialog, IconButton, NumberField, Panel, Section, Segmented, Select, Slider, Toggle } from './kit';

export const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
export const floorName = (i: number) => (i === 0 ? 'Ground floor' : `Floor ${i}`);

function Fact<T>({ label, of, show }: { label: string; of: Sourced<T>; show: (v: T) => string }) {
  return (
    <div className="fact">
      <dt>{label}</dt>
      <dd>
        <b>{of.basis === 'assumed' || of.basis === 'derived' ? '≈ ' : ''}{show(of.value)}</b>
        <BasisMark basis={of.basis} source={of.source} />
        <small>{of.source}</small>
      </dd>
    </div>
  );
}

function Facts({ spec, building, elevation }: { spec: BuildingSpec; building?: GeoBuilding; elevation?: MapSelection['elevation'] }) {
  const recorded = Math.round(spec.completeness * 6);
  const levels = building?.attributes.levels;
  return (
    <>
      <div className="trust">
        <div>
          <span className="ticks" aria-hidden>
            {Array.from({ length: 6 }, (_, i) => (
              <i key={i} className={i < recorded ? 'on' : ''} />
            ))}
          </span>
          <span>{recorded} of 6 details recorded</span>
        </div>
        <span className={`confidence ${spec.confidence}`}>{title(spec.confidence)} confidence</span>
      </div>
      <dl className="facts">
        <Fact label="Height" of={spec.height} show={(v) => `${v.toFixed(1)} m`} />
        <Fact label="Floors" of={spec.floorCount} show={(v) => `${v}`} />
        <Fact label="Use" of={spec.category} show={title} />
        <Fact label="Roof" of={spec.roofShape} show={title} />
        <div className="fact">
          <dt>Footprint</dt>
          <dd>
            <b>{Math.round(spec.areaM2).toLocaleString('en')} m²</b>
            <BasisMark basis="derived" source="Computed from the mapped outline" />
            <small>Computed from the mapped outline</small>
          </dd>
        </div>
        {elevation !== undefined && (
          <div className="fact">
            <dt>Ground level</dt>
            <dd>
              {typeof elevation === 'number' ? (
                <>
                  <b>≈ {Math.round(elevation)} m</b>
                  <BasisMark basis="derived" source="AWS Terrain Tiles elevation model" />
                  <small>Above sea level, from an elevation model</small>
                </>
              ) : (
                <span className="quiet">{elevation === 'loading' ? 'Looking it up…' : 'Not available right now'}</span>
              )}
            </dd>
          </div>
        )}
      </dl>
      {!levels && spec.floorCount.basis !== 'edited' && <p className="hint">The number of floors is not recorded for this building.</p>}
      {spec.notes.map((n) => (
        <p className="hint" key={n}>{n}</p>
      ))}
    </>
  );
}

function Source({ building, spec }: { building?: GeoBuilding; spec: BuildingSpec }) {
  const p = spec.provenance;
  return (
    <Section title="Source" open={false}>
      <dl className="plain">
        <dt>Outline</dt>
        <dd>
          {p.dataset}, through {p.provider}
        </dd>
        {p.updatedAt && (
          <>
            <dt>Last edited</dt>
            <dd>{new Date(p.updatedAt).toLocaleDateString()}</dd>
          </>
        )}
        <dt>Retrieved</dt>
        <dd>{new Date(p.retrievedAt).toLocaleString()}</dd>
        <dt>Licence</dt>
        <dd>
          {p.license}. {p.attribution}
        </dd>
        <dt>Position</dt>
        <dd className="mono">{formatLonLat(spec.frame.lonLat)}</dd>
        {building?.rawClass && (
          <>
            <dt>Class in the data</dt>
            <dd>{building.rawClass}</dd>
          </>
        )}
      </dl>
      {p.recordUrl && /^https:\/\//.test(p.recordUrl) && (
        <a className="link" href={p.recordUrl} target="_blank" rel="noreferrer">
          Open the record <ExternalLink size={13} aria-hidden />
        </a>
      )}
    </Section>
  );
}

function RadiusPicker({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const profile = useAppState((s) => s.quality.profile.name);
  const options = profile === 'low' ? [60, 110, 180] : profile === 'balanced' ? [80, 170, 300] : [100, 230, 450];
  return <Segmented label="Surroundings to rebuild" value={value} options={options.map((v) => ({ value: v, label: `${v} m` }))} onChange={onChange} />;
}

/** What is known about the building picked on the map. */
export function MapBuildingPanel() {
  const app = useApp();
  const selection = useAppState((s) => s.selection)!;
  const [radius, setRadius] = useState(app.radiusDefault);
  const { building, spec, elevation } = selection;
  return (
    <Panel
      side="right" title={building.name ?? building.address ?? 'Unnamed building'} onClose={() => app.clearSelection()}
      actions={
        <Button tone="primary" icon={Box} onClick={() => void app.generateAround(building, radius)}>
          Open in 3D
        </Button>
      }
    >
      <p className="lede">{[building.rawClass && title(building.rawClass), building.name && building.address].filter(Boolean).join(' · ') || 'No name or class recorded'}</p>
      <ElevationDrawing spec={spec} />
      <Facts spec={spec} building={building} elevation={elevation} />
      <RadiusPicker value={radius} onChange={setRadius} />
      <Source building={building} spec={spec} />
    </Panel>
  );
}

/** A drawn rectangle, or a clicked spot with nothing recorded on it. */
export function AreaCard() {
  const app = useApp();
  const { rectangle, pin, near } = useAppState((s) => ({ rectangle: s.rectangle, pin: s.pinEmpty ? s.pin : null, near: (s.map?.metresPerPixel ?? 1e9) < 12 }));
  const [radius, setRadius] = useState(app.radiusDefault);
  if (rectangle) {
    const { width, height, areaM2 } = bboxSize(rectangle);
    const large = areaM2 > MAX_AREA_M2;
    return (
      <Panel
        side="right" title="Selected area" onClose={() => app.clearSelection()}
        actions={
          <>
            <Button tone="primary" icon={Box} disabled={large} onClick={() => void app.generateRectangle(rectangle)}>
              Rebuild in 3D
            </Button>
            <Button onClick={() => app.setTool('rectangle')}>Draw again</Button>
          </>
        }
      >
        <p className="figure">
          {formatDistance(width)} × {formatDistance(height)}
        </p>
        <p className="mono quiet">{formatLonLat(bboxCentre(rectangle), 4)}</p>
        {large ? <p className="hint warn">This is {(areaM2 / 1e6).toFixed(1)} km². Up to {MAX_AREA_M2 / 1e6} km² can be rebuilt at once.</p> : <p>Every mapped building inside will be rebuilt from open data. Missing heights and roofs are filled in with assumptions and marked as such.</p>}
      </Panel>
    );
  }
  if (!pin || !near) return null;
  return (
    <Panel
      side="right" title="Selected spot" onClose={() => app.clearSelection()}
      actions={
        <Button tone="primary" icon={Box} onClick={() => void app.generatePoint(pin, radius)}>
          Rebuild in 3D
        </Button>
      }
    >
      <p className="mono">{formatLonLat(pin)}</p>
      <p>No building is recorded at this spot. You can still rebuild what stands around it.</p>
      <RadiusPicker value={radius} onChange={setRadius} />
    </Panel>
  );
}

/** Overview of the generated area, before any building is picked. */
export function AreaPanel() {
  const app = useApp();
  const { area, has3d, streaming } = useAppState((s) => ({ area: s.area!, has3d: s.scene3d === 'ready', streaming: s.streaming }));
  const [open, setOpen] = useState(true);
  const specs = Object.values(area.specs);
  const recorded = specs.filter((s) => s.height.basis === 'documented').length;
  if (!open) return <button type="button" className="reopen" onClick={() => setOpen(true)}>{area.label}</button>;
  return (
    <Panel
      side="right" title={area.label} onClose={() => setOpen(false)}
      actions={
        has3d && (
          <>
            <Button tone="primary" icon={Footprints} onClick={() => app.walkStreets()}>
              Walk the streets
            </Button>
            <Button icon={Download} onClick={() => void app.exportArea()}>
              Export GLB
            </Button>
          </>
        )
      }
    >
      <p>Pick a building to open it.</p>
      <dl className="plain">
        <dt>Buildings</dt>
        <dd>{specs.length}</dd>
        <dt>Recorded heights</dt>
        <dd>
          {recorded} of {specs.length}. The rest are estimates.
        </dd>
        <dt>Source</dt>
        <dd>{area.source.provider}</dd>
        <dt>Retrieved</dt>
        <dd>{new Date(area.source.retrievedAt).toLocaleDateString()}</dd>
      </dl>
      {streaming.loading > 0 && <p className="quiet" role="status">Building {streaming.loading} more blocks…</p>}
      {area.omitted > 0 && <p className="hint">{area.omitted} buildings further out were left out to keep this device responsive.</p>}
      {area.skipped > 0 && <p className="hint">{area.skipped} outlines were too small or damaged to rebuild.</p>}
      <p className="hint">The ground is drawn flat. Streets, water and trees are for orientation only.</p>
      <p className="quiet small">{area.source.attribution}</p>
    </Panel>
  );
}

/** The building picked in the 3D area. */
export function SceneBuildingPanel() {
  const app = useApp();
  const { spec, building, model, open, cut, has3d, id } = useAppState((s) => {
    const id = s.selectedId!;
    return { id, spec: s.area!.specs[id], building: s.area!.buildings.find((b) => b.id === id), model: s.interiors[id], open: s.openId === id, cut: s.cut, has3d: s.scene3d === 'ready' };
  });
  const [exporting, setExporting] = useState(false);
  const inside = open && cut !== null;
  return (
    <Panel
      side="right" title={spec.name ?? building?.address ?? 'Unnamed building'} onClose={() => app.selectInScene(null)}
      actions={
        <>
          {has3d && (
            <Button tone="primary" icon={DoorOpen} onClick={() => app.walkIn(id)}>
              Walk in
            </Button>
          )}
          <Button icon={inside ? X : Layers2} onClick={() => app.lookInside(id, inside ? null : 0)}>
            {inside ? 'Close it up' : 'Look inside'}
          </Button>
          <Button icon={PencilRuler} onClick={() => app.openPlan(cut ?? 0)}>
            Edit plan
          </Button>
        </>
      }
    >
      <ElevationDrawing spec={spec} floor={open ? cut : null} onFloor={(i) => app.lookInside(id, i)} />
      {inside && <FloorStepper count={spec.floors.length} floor={cut} onFloor={(i) => app.lookInside(id, i)} />}
      {open && model && <InteriorSection id={id} />}
      <Facts spec={spec} building={building} />
      <Assumptions spec={spec} id={id} />
      {open && has3d && (
        <Button icon={Download} onClick={() => setExporting(true)}>
          Export this building
        </Button>
      )}
      <Source building={building} spec={spec} />
      {exporting && <ExportDialog id={id} onClose={() => setExporting(false)} />}
    </Panel>
  );
}

export function FloorStepper({ count, floor, onFloor }: { count: number; floor: number; onFloor: (i: number) => void }) {
  return (
    <div className="stepper" role="group" aria-label="Floor">
      <button type="button" disabled={floor <= 0} onClick={() => onFloor(floor - 1)} aria-label="Floor below">
        −
      </button>
      <span aria-live="polite">{floorName(floor)}</span>
      <button type="button" disabled={floor >= count - 1} onClick={() => onFloor(floor + 1)} aria-label="Floor above">
        +
      </button>
    </div>
  );
}

function InteriorSection({ id }: { id: string }) {
  const app = useApp();
  const { model, cut } = useAppState((s) => ({ model: s.interiors[id], cut: s.cut }));
  return (
    <Section title="Interior">
      <ClassBadge of={model.classification} long />
      {model.classification !== 'simulated' && <p className="small">{model.source}{model.attribution && ` · ${model.attribution}`}</p>}
      {model.notes.map((n) => (
        <p className="hint" key={n}>{n}</p>
      ))}
      {!model.mapped && (
        <>
          <Slider label="Room size" value={model.preferences.roomScale} min={0.7} max={1.6} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onCommit={(roomScale) => app.regenerateInterior({ ...model.preferences, roomScale })} />
          <Slider label="Furniture" value={model.preferences.furnishing} min={0} max={1} step={0.05} format={(v) => (v ? `${Math.round(v * 100)}%` : 'None')} onCommit={(furnishing) => app.regenerateInterior({ ...model.preferences, furnishing })} />
          <Slider label="Corridor width" value={model.preferences.corridorWidth} min={1.2} max={3} step={0.1} format={(v) => `${v.toFixed(1)} m`} onCommit={(corridorWidth) => app.regenerateInterior({ ...model.preferences, corridorWidth })} />
        </>
      )}
      <div className="row">
        {cut !== null && !model.mapped && (
          <Button icon={RefreshCw} onClick={() => app.regenerateFloor(cut)}>
            New rooms on this floor
          </Button>
        )}
        <Button icon={RefreshCw} onClick={() => app.regenerateInterior()}>
          {model.mapped || model.classification !== 'simulated' ? 'Use a simulated interior' : 'New rooms everywhere'}
        </Button>
        <Button icon={Search} onClick={() => void app.findMappedInterior(id)}>
          Find mapped rooms
        </Button>
      </div>
    </Section>
  );
}

function Assumptions({ spec, id }: { spec: BuildingSpec; id: string }) {
  const app = useApp();
  const overrides = useAppState((s) => s.overrides[id]);
  return (
    <Section title="Change the model" open={false}>
      <p className="small">These change your model only, never the source data.</p>
      <Select label="Use" value={spec.category.value} options={CATEGORIES.map((c) => ({ value: c, label: title(c) }))} onChange={(category) => app.override(id, { category })} />
      <div className="pair">
        <NumberField label="Height" value={spec.height.value} min={2.5} max={900} unit="m" onCommit={(height) => app.override(id, { height })} />
        <NumberField label="Floors" value={spec.floors.length} min={1} max={200} step={1} digits={0} onCommit={(floors) => app.override(id, { floors: Math.round(floors) })} />
      </div>
      <Select label="Roof" value={spec.roofShape.value} options={ROOF_SHAPES.map((r) => ({ value: r, label: title(r) }))} onChange={(roofShape) => app.override(id, { roofShape })} />
      {overrides && Object.keys(overrides).length > 0 && (
        <Button onClick={() => app.override(id, { category: undefined, height: undefined, floors: undefined, roofShape: undefined, floorHeights: undefined })}>Back to the recorded values</Button>
      )}
    </Section>
  );
}

function ExportDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const app = useApp();
  const { uploads, floors, simulated } = useAppState((s) => ({ uploads: s.contributions.filter((c) => c.buildingId === id && c.placement).length, floors: s.area!.specs[id].floors.length, simulated: s.interiors[id]?.classification === 'simulated' }));
  const [withUploads, setWith] = useState(false);
  return (
    <Dialog
      title="Export as GLB" onClose={onClose}
      actions={
        <>
          <Button tone="primary" icon={Download} onClick={() => (onClose(), void app.exportBuilding(withUploads))}>
            Export GLB
          </Button>
          <Button tone="quiet" onClick={onClose}>Cancel</Button>
        </>
      }
    >
      <p>The file holds the exterior and all {floors} {floors === 1 ? 'floor' : 'floors'} with furniture, at real-world scale in metres.</p>
      {simulated && <p>Its interior is simulated. That is written into the file, along with the data sources and their licence.</p>}
      {uploads > 0 && <Toggle label={`Include ${uploads} uploaded ${uploads === 1 ? 'model' : 'models'}`} hint="Uploads can show private spaces. They stay out unless you turn this on." checked={withUploads} onChange={setWith} />}
    </Dialog>
  );
}

/** What the visitor or the pointer picked inside a building. */
export function ItemChip() {
  const app = useApp();
  const { item, simulated } = useAppState((s) => ({ item: s.item, simulated: (s.openId && s.interiors[s.openId]?.classification) === 'simulated' }));
  useEffect(() => {
    if (!item) return;
    const t = setTimeout(() => app.store.setState({ item: null }), 7000);
    return () => clearTimeout(t);
  }, [app, item]);
  if (!item) return null;
  return (
    <div className="item-chip" role="status">
      <span>
        <b>{item.label}</b> {simulated && <small>Simulated</small>}
      </span>
      <Button
        onClick={() => {
          void import('@/interior/edit').then(({ removeItem }) => app.edit(item.floor, (l) => removeItem(l, item.id)));
          app.store.setState({ item: null });
        }}
      >
        Remove
      </Button>
      <IconButton icon={X} label="Dismiss" onClick={() => app.store.setState({ item: null })} />
    </div>
  );
}
