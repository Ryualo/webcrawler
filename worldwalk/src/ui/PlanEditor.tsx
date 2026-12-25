import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Armchair, DoorOpen, Eraser, Focus, MousePointer2, Redo2, RefreshCw, RotateCw, Sofa, SplitSquareHorizontal, Trash2, Undo2, X } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { clamp, pointInPolygon, pointSegment } from '@/core/polygon';
import type { Pt } from '@/core/types';
import { CATALOGUE, furniture, type FurnitureId } from '@/interior/catalogue';
import { addDoor, addItem, mergeRooms, moveRoom, moveWall, removeDoor, removeItem, setRoom, splitRoom, updateItem, wallRange } from '@/interior/edit';
import { ROOM_TYPES, roomInfo, type DerivedFloor, type RoomType, type WallRun } from '@/interior/types';
import { openingsOn } from '@/reconstruction/facade';
import type { BuildingSpec } from '@/reconstruction/spec';
import type { Contribution } from '@/io/contributions';
import { FloorStepper, floorName } from './BuildingPanel';
import { useApp, useAppState } from './context';
import { Button, ClassBadge, IconButton, NumberField, Select, Slider, TextField } from './kit';
import { useLayout } from './layout';
import { planBox, planPath } from './MiniPlan';

type Tool = 'select' | 'door' | 'split' | 'furniture';
type Picked = { kind: 'room' | 'item' | 'door'; id: string } | null;
type Drag =
  | { kind: 'pan'; from: Pt; view: Box; moved: boolean }
  | { kind: 'wall'; axis: 'u' | 'v'; at: number; pos: number; min: number; max: number; to: number }
  | { kind: 'item'; id: string; offset: Pt; at: Pt; moved: boolean };
type Box = [number, number, number, number];

const TOOLS: { id: Tool; icon: typeof DoorOpen; label: string; hint: string }[] = [
  { id: 'select', icon: MousePointer2, label: 'Select', hint: 'Drag walls or furniture. Tap a room to change it.' },
  { id: 'door', icon: DoorOpen, label: 'Add door', hint: 'Tap an inside wall to put a door in it.' },
  { id: 'split', icon: SplitSquareHorizontal, label: 'Add wall', hint: 'Tap inside a room to divide it. R turns the wall.' },
  { id: 'furniture', icon: Armchair, label: 'Furniture', hint: 'Choose a piece, then tap where it goes. R turns it.' },
];
const ROOM_OPTIONS = (Object.keys(ROOM_TYPES) as RoomType[]).filter((t) => !['stairs', 'elevator', 'void'].includes(t)).map((t) => ({ value: t, label: roomInfo(t).label })).sort((a, b) => a.label.localeCompare(b.label));
const FURNITURE_OPTIONS = (Object.keys(CATALOGUE) as FurnitureId[]).map((t) => ({ value: t, label: CATALOGUE[t].label })).sort((a, b) => a.label.localeCompare(b.label));

/** Drawing board for one storey. Every change shows up in the 3D view at once. */
export function PlanEditor() {
  const app = useApp();
  const layoutMode = useLayout();
  const { spec, model, floor, undo, redo, uploads } = useAppState((s) => ({
    spec: s.area!.specs[s.openId!], model: s.interiors[s.openId!], floor: s.planFloor, undo: s.undo.length, redo: s.redo.length, uploads: s.contributions,
  }));
  const derived = useMemo(() => app.derive(spec, model, floor), [app, spec, model, floor]);
  useEffect(() => {
    if (!derived) app.ensureFloor(floor);
  }, [app, derived, floor]);
  const plan = model.mapped ? null : (model.floors[floor] ?? null);

  const home = useMemo(() => planBox(spec.footprint, 1.2) as Box, [spec]);
  const [view, setView] = useState<Box>(home);
  useEffect(() => setView(home), [home]);
  const [tool, setTool] = useState<Tool>('select');
  const [piece, setPiece] = useState<FurnitureId>('sofa');
  const [turn, setTurn] = useState(0);
  const [picked, setPicked] = useState<Picked>(null);
  const [merging, setMerging] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [cursor, setCursor] = useState<Pt | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const touches = useRef(new Map<number, Pt>());
  const pinch = useRef(0);
  useEffect(() => (setPicked(null), setMerging(false)), [floor, tool]);
  const underlay = uploads.find((c) => c.kind === 'floorplan' && c.buildingId === spec.id && c.floor === floor && c.underlay);

  const toPlan = useCallback((e: { clientX: number; clientY: number }): Pt => {
    const m = svg.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return [p.x, -p.y];
  }, []);
  const unit = view[2] / Math.max(1, svg.current?.clientWidth ?? 600); // metres per pixel
  const roomAt = (p: Pt) => derived?.rooms.find((r) => pointInPolygon(p, r.polygon)) ?? null;
  const splitAxis = (p: Pt): 'u' | 'v' => {
    const c = plan?.cells.find((x) => p[0] > x.rect.u0 && p[0] < x.rect.u1 && p[1] > x.rect.v0 && p[1] < x.rect.v1);
    const along = c && c.rect.u1 - c.rect.u0 < c.rect.v1 - c.rect.v0 ? 'v' : 'u';
    return turn % 2 ? (along === 'u' ? 'v' : 'u') : along;
  };

  const remove = useCallback(() => {
    if (!picked) return;
    if (picked.kind === 'item') app.edit(floor, (l) => removeItem(l, picked.id));
    else if (picked.kind === 'door') app.edit(floor, (l) => removeDoor(l, picked.id));
    else return;
    setPicked(null);
  }, [app, floor, picked]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, dialog')) return;
      const z = e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey);
      if (z) (e.shiftKey ? app.redo() : app.undo(), e.preventDefault());
      else if (e.key === 'Delete' || e.key === 'Backspace') remove();
      else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey) {
        setTurn((t) => t + 1);
        if (picked?.kind === 'item') rotate();
      } else if (e.key === 'Escape') {
        if (picked || tool !== 'select') (setPicked(null), setTool('select'));
        else app.closePlan();
      } else return;
      e.stopPropagation();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
  const rotate = () => {
    const it = plan?.items.find((i) => i.id === picked?.id);
    if (it) app.edit(floor, (l, inner) => updateItem(l, inner, it.id, { angle: it.angle + Math.PI / 2 }));
  };

  const zoom = (k: number, at: Pt) => setView(([x, y, w, h]) => {
    const nw = clamp(w * k, 2.5, home[2] * 3);
    const f = nw / w;
    return [at[0] - (at[0] - x) * f, -at[1] - (-at[1] - y) * f, nw, h * f];
  });
  // React attaches wheel listeners passively, which cannot stop the page from scrolling.
  useEffect(() => {
    const el = svg.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(Math.exp(e.deltaY * 0.0014), toPlan(e));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });

  const down = (e: PointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    touches.current.set(e.pointerId, [e.clientX, e.clientY]);
    if (touches.current.size > 1) {
      pinch.current = 0;
      return setDrag(null);
    }
    const p = toPlan(e);
    if (tool === 'select' && plan && derived) {
      const reach = Math.max(0.12, (layoutMode.touch ? 16 : 8) * unit);
      const item = [...plan.items].reverse().find((i) => {
        const f = furniture(i.type);
        if (!f) return false;
        const [dx, dy] = [p[0] - i.u, p[1] - i.v];
        const [c, s] = [Math.cos(-i.angle), Math.sin(-i.angle)];
        return Math.abs(dx * c - dy * s) < Math.max(f.w / 2, reach * 0.6) && Math.abs(dx * s + dy * c) < Math.max(f.d / 2, reach * 0.6);
      });
      const wall = nearestWall(derived.walls, p, reach);
      const onDoor = wall && plan.doors.find((d) => wall.line && d.axis === wall.line.axis && Math.abs(d.at - wall.line.at) < 0.02 && Math.abs(d.pos - (d.axis === 'u' ? p[1] : p[0])) < d.width / 2);
      if (onDoor) {
        setPicked({ kind: 'door', id: onDoor.id });
        return;
      }
      if (item && !(wall && !picked)) {
        setPicked({ kind: 'item', id: item.id });
        return setDrag({ kind: 'item', id: item.id, offset: [item.u - p[0], item.v - p[1]], at: [item.u, item.v], moved: false });
      }
      if (wall?.line) {
        const pos = wall.line.axis === 'u' ? p[1] : p[0];
        const range = wallRange(plan, wall.line.axis, wall.line.at, pos);
        if (range) return setDrag({ kind: 'wall', axis: wall.line.axis, at: wall.line.at, pos, ...range, to: wall.line.at });
        app.notify('info', 'This wall is fixed: stairs and shafts line up through every floor.');
      }
    }
    setDrag({ kind: 'pan', from: [e.clientX, e.clientY], view, moved: false });
  };

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const p = toPlan(e);
    setCursor(p);
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, [e.clientX, e.clientY]);
    if (touches.current.size === 2) {
      const [a, b] = [...touches.current.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch.current) zoom(pinch.current / d, toPlan({ clientX: (a[0] + b[0]) / 2, clientY: (a[1] + b[1]) / 2 }));
      pinch.current = d;
      return;
    }
    if (!drag) return;
    if (drag.kind === 'pan') {
      const [dx, dy] = [e.clientX - drag.from[0], e.clientY - drag.from[1]];
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      const scale = 1 / svg.current!.getScreenCTM()!.a;
      setView([drag.view[0] - dx * scale, drag.view[1] - dy * scale, drag.view[2], drag.view[3]]);
      if (!drag.moved) setDrag({ ...drag, moved: true });
    } else if (drag.kind === 'wall') setDrag({ ...drag, to: Math.round(clamp(drag.axis === 'u' ? p[0] : p[1], drag.min, drag.max) * 20) / 20 });
    else setDrag({ ...drag, at: [p[0] + drag.offset[0], p[1] + drag.offset[1]], moved: true });
  };

  const up = (e: PointerEvent<SVGSVGElement>) => {
    touches.current.delete(e.pointerId);
    if (e.type === 'pointercancel') return setDrag(null);
    const p = toPlan(e);
    const d = drag;
    setDrag(null);
    if (!d || !plan) return;
    if (d.kind === 'wall') {
      if (Math.abs(d.to - d.at) > 0.02) app.edit(floor, (l, inner) => moveWall(l, inner, d.axis, d.at, d.pos, d.to));
      else setPicked(null);
    } else if (d.kind === 'item') {
      if (d.moved) app.edit(floor, (l, inner) => updateItem(l, inner, d.id, { u: d.at[0], v: d.at[1] }));
    } else if (!d.moved) {
      if (tool === 'door') app.edit(floor, (l, inner) => addDoor(l, inner, p));
      else if (tool === 'furniture') app.edit(floor, (l, inner) => addItem(l, inner, piece, p, (turn * Math.PI) / 2));
      else {
        const room = roomAt(p);
        if (tool === 'split') {
          const axis = splitAxis(p);
          if (room) app.edit(floor, (l, inner) => splitRoom(l, inner, room.cellId, axis, axis === 'u' ? p[0] : p[1]));
        } else if (merging && picked?.kind === 'room' && room && room.cellId !== picked.id) {
          app.edit(floor, (l, inner) => mergeRooms(l, inner, picked.id, room.cellId));
          setMerging(false);
        } else setPicked(room ? { kind: 'room', id: room.cellId } : null);
      }
    }
  };

  const hint = merging ? 'Tap the neighbouring room to join.' : TOOLS.find((t) => t.id === tool)!.hint;
  return (
    <section className={`plan plan-${layoutMode.plan} ${layoutMode.landscape ? 'wide' : ''}`} aria-label="Floor plan editor" data-testid="plan-editor">
      <header>
        <h2>Plan</h2>
        <FloorStepper count={spec.floors.length} floor={floor} onFloor={(i) => app.openPlan(i)} />
        <span className="spacer" />
        <IconButton icon={Undo2} label="Undo" disabled={!undo} onClick={() => app.undo()} />
        <IconButton icon={Redo2} label="Redo" disabled={!redo} onClick={() => app.redo()} />
        <IconButton icon={Focus} label="Show the whole floor" onClick={() => setView(home)} />
        <IconButton icon={X} label="Close the plan" onClick={() => app.closePlan()} />
      </header>
      {plan && (
        <div className="plan-tools" role="toolbar" aria-label="Drawing tools">
          {TOOLS.map((t) => (
            <button type="button" key={t.id} aria-pressed={tool === t.id} onClick={() => setTool(t.id)}>
              <t.icon size={17} strokeWidth={1.75} aria-hidden />
              {t.label}
            </button>
          ))}
        </div>
      )}
      <div className="plan-board">
        <svg ref={svg} viewBox={view.join(' ')} className={`tool-${tool} ${drag?.kind === 'pan' && drag.moved ? 'panning' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => setCursor(null)} role="img" aria-label={`Plan of ${floorName(floor).toLowerCase()} with ${derived?.rooms.length ?? 0} rooms`}>
          <Grid box={view} />
          <path className="shell" d={planPath(spec.footprint)} fillRule="evenodd" />
          {derived && <Rooms derived={derived} picked={picked?.kind === 'room' ? picked.id : null} />}
          {underlay && <Underlay of={underlay} />}
          {derived && <Walls derived={derived} picked={picked?.kind === 'door' ? picked.id : null} />}
          <Outside spec={spec} floor={floor} />
          {plan && (
            <g className="items">
              {plan.items.map((i) => {
                const f = furniture(i.type);
                if (!f) return null;
                const at = drag?.kind === 'item' && drag.id === i.id ? drag.at : [i.u, i.v];
                return (
                  <g key={i.id} className={picked?.id === i.id ? 'on' : ''} transform={`translate(${at[0]} ${-at[1]}) rotate(${(-i.angle * 180) / Math.PI})`}>
                    <rect x={-f.w / 2} y={-f.d / 2} width={f.w} height={f.d} rx={0.05} />
                    <path d={`M${-f.w / 2 + 0.08} ${f.d / 2 - 0.07}H${f.w / 2 - 0.08}`} />
                    <title>{f.label}</title>
                  </g>
                );
              })}
            </g>
          )}
          {derived && <RoomNames derived={derived} unit={unit} />}
          {drag?.kind === 'wall' && (
            <line className="ghost-wall" {...(drag.axis === 'u' ? { x1: drag.to, x2: drag.to, y1: view[1], y2: view[1] + view[3] } : { y1: -drag.to, y2: -drag.to, x1: view[0], x2: view[0] + view[2] })} />
          )}
          {cursor && !drag && plan && tool === 'furniture' && <Ghost piece={piece} at={cursor} turn={turn} />}
          {cursor && !drag && plan && tool === 'split' && roomAt(cursor) && <SplitGhost at={cursor} axis={splitAxis(cursor)} cells={plan.cells} />}
        </svg>
        {model.classification === 'simulated' && <span className="plan-stamp">Simulated layout</span>}
      </div>
      <div className="plan-side">
        <p className="plan-hint" role="status">{model.mapped ? 'Mapped rooms can’t be edited here. Improve them in OpenStreetMap, or switch to a simulated interior.' : hint}</p>
        {plan && tool === 'furniture' && (
          <>
            <Select label="Piece" value={piece} options={FURNITURE_OPTIONS} onChange={setPiece} />
            <Button icon={RotateCw} onClick={() => setTurn((t) => t + 1)}>Turn 90°</Button>
          </>
        )}
        {plan && tool === 'split' && <Button icon={RotateCw} onClick={() => setTurn((t) => t + 1)}>Turn the wall</Button>}
        {plan && derived && picked && <Inspector picked={picked} derived={derived} floor={floor} onMerge={() => setMerging(true)} onRotate={rotate} onRemove={remove} />}
        {plan && !picked && tool === 'select' && <FloorTools floor={floor} height={spec.floors[floor].height} underlay={underlay} derived={derived} />}
        <ClassBadge of={model.classification} long />
      </div>
    </section>
  );
}

const Outside = memo(function Outside({ spec, floor }: { spec: BuildingSpec; floor: number }) {
  return (
    <g className="windows">
      {spec.edges.flatMap((e, k) => {
        const [dx, dy] = [(e.b[0] - e.a[0]) / e.length, (e.b[1] - e.a[1]) / e.length];
        return openingsOn(spec, spec.floors[floor], k).map((o) => (
          <line key={`${k}/${o.offset}`} className={o.kind} x1={e.a[0] + dx * (o.offset - o.width / 2)} y1={-(e.a[1] + dy * (o.offset - o.width / 2))} x2={e.a[0] + dx * (o.offset + o.width / 2)} y2={-(e.a[1] + dy * (o.offset + o.width / 2))} />
        ));
      })}
    </g>
  );
});

function nearestWall(walls: WallRun[], p: Pt, reach: number): WallRun | null {
  let best: WallRun | null = null;
  let bestD = reach;
  for (const w of walls) {
    const { d } = pointSegment(p, w.a, w.b);
    if (d < bestD) [best, bestD] = [w, d];
  }
  return best;
}

function Grid({ box: [x, y, w, h] }: { box: Box }) {
  const step = w > 60 ? 10 : w > 25 ? 5 : 1;
  const lines: string[] = [];
  for (let u = Math.ceil(x / step) * step; u < x + w; u += step) lines.push(`M${u} ${y}V${y + h}`);
  for (let v = Math.ceil(y / step) * step; v < y + h; v += step) lines.push(`M${x} ${v}H${x + w}`);
  return <path className="grid" d={lines.join('')} />;
}

function Rooms({ derived, picked }: { derived: DerivedFloor; picked: string | null }) {
  return (
    <g className="rooms">
      {derived.rooms.map((r) => (
        <path key={r.id} d={planPath(r.polygon)} fillRule="evenodd" fill={roomInfo(r.type).tint} className={`${picked === r.cellId ? 'on' : ''} ${r.type === 'void' ? 'void' : ''}`} />
      ))}
    </g>
  );
}

function RoomNames({ derived, unit }: { derived: DerivedFloor; unit: number }) {
  return (
    <g className="room-names">
      {derived.rooms.map((r) => {
        const size = 11 * unit;
        const us = r.polygon.outer.map((p) => p[0]);
        const fits = Math.max(...us) - Math.min(...us) > r.name.length * size * 0.56;
        return r.type === 'void' || !fits ? null : (
          <text key={r.id} x={r.centre[0]} y={-r.centre[1]} fontSize={size}>
            {r.name}
            <tspan x={r.centre[0]} dy={size * 1.2} fontSize={size * 0.86}>{r.area.toFixed(1)} m²</tspan>
          </text>
        );
      })}
    </g>
  );
}

function Walls({ derived, picked }: { derived: DerivedFloor; picked: string | null }) {
  return (
    <g className="walls">
      {derived.walls.map((w, i) => {
        const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
        const at = (d: number): Pt => [w.a[0] + ((w.b[0] - w.a[0]) * d) / l, w.a[1] + ((w.b[1] - w.a[1]) * d) / l];
        const parts: [number, number][] = [];
        let from = 0;
        for (const o of [...w.openings].sort((a, b) => a.offset - b.offset)) {
          parts.push([from, o.offset - o.width / 2]);
          from = o.offset + o.width / 2;
        }
        parts.push([from, l]);
        return (
          <g key={i}>
            {parts.filter(([a, b]) => b > a).map(([a, b]) => {
              const [p, q] = [at(a), at(b)];
              return <line key={a} x1={p[0]} y1={-p[1]} x2={q[0]} y2={-q[1]} strokeWidth={w.thickness} />;
            })}
            {w.openings.map((o) => {
              const [p, q] = [at(o.offset - o.width / 2), at(o.offset + o.width / 2)];
              const n: Pt = [-(q[1] - p[1]), q[0] - p[0]];
              return (
                <g key={o.doorId} className={`door ${o.kind} ${picked === o.doorId ? 'on' : ''}`}>
                  <line x1={p[0]} y1={-p[1]} x2={q[0]} y2={-q[1]} />
                  {o.kind === 'door' && <path d={`M${p[0]} ${-p[1]}L${p[0] + n[0]} ${-(p[1] + n[1])}A${o.width} ${o.width} 0 0 1 ${q[0]} ${-q[1]}`} />}
                </g>
              );
            })}
          </g>
        );
      })}
    </g>
  );
}

function Ghost({ piece, at, turn }: { piece: FurnitureId; at: Pt; turn: number }) {
  const f = CATALOGUE[piece];
  return <rect className="ghost" x={-f.w / 2} y={-f.d / 2} width={f.w} height={f.d} transform={`translate(${at[0]} ${-at[1]}) rotate(${-turn * 90})`} />;
}

function SplitGhost({ at, axis, cells }: { at: Pt; axis: 'u' | 'v'; cells: { rect: { u0: number; u1: number; v0: number; v1: number } }[] }) {
  const c = cells.find(({ rect: r }) => at[0] > r.u0 && at[0] < r.u1 && at[1] > r.v0 && at[1] < r.v1)?.rect;
  if (!c) return null;
  return <line className="ghost-wall" {...(axis === 'u' ? { x1: at[0], x2: at[0], y1: -c.v0, y2: -c.v1 } : { x1: c.u0, x2: c.u1, y1: -at[1], y2: -at[1] })} />;
}

function Underlay({ of: c }: { of: Contribution }) {
  const app = useApp();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live: string | null = null;
    let gone = false;
    app.storage.contributionFile(c.id).then((f) => {
      if (!gone) setUrl((live = URL.createObjectURL(f)));
    }, () => undefined);
    return () => {
      gone = true;
      if (live) URL.revokeObjectURL(live);
    };
  }, [app, c.id]);
  const u = c.underlay!;
  const [w, h] = (c.details.pixels ?? [1000, 1000]).map((v) => v * u.scale);
  return url ? <image href={url} x={-w / 2} y={-h / 2} width={w} height={h} opacity={u.opacity} preserveAspectRatio="none" transform={`translate(${u.u} ${-u.v}) rotate(${(-u.angle * 180) / Math.PI})`} /> : null;
}

function Inspector({ picked, derived, floor, onMerge, onRotate, onRemove }: { picked: NonNullable<Picked>; derived: DerivedFloor; floor: number; onMerge: () => void; onRotate: () => void; onRemove: () => void }) {
  const app = useApp();
  const layout = useAppState((s) => s.interiors[s.openId!].floors[floor]);
  const cell = picked.kind === 'room' ? layout.cells.find((c) => c.id === picked.id) : null;
  const [name, setName] = useState(cell?.name ?? '');
  useEffect(() => setName(cell?.name ?? ''), [cell?.id, cell?.name]);
  if (picked.kind === 'item') {
    const it = layout.items.find((i) => i.id === picked.id);
    if (!it) return null;
    const nudge = (u: number, v: number) => app.edit(floor, (l, inner) => updateItem(l, inner, it.id, { u: it.u + u, v: it.v + v }));
    return (
      <div className="inspector">
        <h3>{furniture(it.type)?.label}</h3>
        <Nudge onNudge={(u, v) => nudge(u * 0.1, v * 0.1)} />
        <div className="row">
          <Button icon={RotateCw} onClick={onRotate}>Turn 90°</Button>
          <Button icon={Trash2} tone="danger" onClick={onRemove}>Remove</Button>
        </div>
      </div>
    );
  }
  if (picked.kind === 'door') {
    const d = layout.doors.find((x) => x.id === picked.id);
    if (!d) return null;
    return (
      <div className="inspector">
        <h3>{d.kind === 'elevator' ? 'Lift door' : d.kind === 'opening' ? 'Opening' : 'Door'}</h3>
        <p className="small">{d.width.toFixed(2)} m wide</p>
        {d.kind !== 'elevator' && <Button icon={Trash2} tone="danger" onClick={onRemove}>Remove</Button>}
      </div>
    );
  }
  const room = derived.rooms.find((r) => r.cellId === picked.id);
  if (!cell || !room) return null;
  const slide = (axis: 'u' | 'v', delta: number) => app.edit(floor, (l, inner) => moveRoom(l, inner, cell.id, axis, delta));
  return (
    <div className="inspector">
      <h3>
        {room.name} <small>{room.area.toFixed(1)} m²</small>
      </h3>
      {cell.fixed ? (
        <p className="small">Stairs and shafts line up through every floor, so they stay where they are.</p>
      ) : (
        <>
          <Select label="Room type" value={cell.type} options={cell.type === 'void' ? [{ value: 'void', label: 'Shaft' }, ...ROOM_OPTIONS] : ROOM_OPTIONS} onChange={(type) => app.edit(floor, (l) => setRoom(l, cell.id, { type }))} />
          <div onBlur={() => name !== (cell.name ?? '') && app.edit(floor, (l) => setRoom(l, cell.id, { name: name.trim() || undefined }))}>
            <TextField label="Name" value={name} placeholder={roomInfo(cell.type).label} onChange={setName} />
          </div>
          <Nudge label="Move the room" onNudge={(u, v) => (u ? slide('u', u * 0.25) : slide('v', v * 0.25))} />
          <div className="row">
            <Button onClick={onMerge}>Join with a neighbour</Button>
            <Button icon={Sofa} onClick={() => app.refurnish(floor, new Set([cell.id]))}>Refurnish</Button>
          </div>
        </>
      )}
      {!room.accessible && room.type !== 'void' && <p className="hint warn">No door leads here.</p>}
    </div>
  );
}

function Nudge({ onNudge, label = 'Move' }: { onNudge: (u: number, v: number) => void; label?: string }) {
  return (
    <div className="nudge" role="group" aria-label={label}>
      <span>{label}</span>
      <IconButton icon={ArrowLeft} label="Left" onClick={() => onNudge(-1, 0)} />
      <IconButton icon={ArrowUp} label="Up" onClick={() => onNudge(0, 1)} />
      <IconButton icon={ArrowDown} label="Down" onClick={() => onNudge(0, -1)} />
      <IconButton icon={ArrowRight} label="Right" onClick={() => onNudge(1, 0)} />
    </div>
  );
}

function FloorTools({ floor, height, underlay, derived }: { floor: number; height: number; underlay?: Contribution; derived: DerivedFloor | null }) {
  const app = useApp();
  const issues = [...new Set(derived?.issues ?? [])];
  return (
    <div className="inspector">
      <h3>{floorName(floor)}</h3>
      <NumberField label="Floor height" value={height} min={2.2} max={9} step={0.1} digits={2} unit="m" onCommit={(v) => app.setFloorHeight(floor, v)} />
      <div className="row">
        <Button icon={RefreshCw} onClick={() => app.regenerateFloor(floor)}>New rooms</Button>
        <Button icon={Sofa} onClick={() => app.refurnish(floor)}>Refurnish</Button>
        <Button icon={Eraser} onClick={() => app.blankFloor(floor)}>Start empty</Button>
      </div>
      {issues.map((i) => (
        <p className="hint warn" key={i}>{i}</p>
      ))}
      {underlay ? <UnderlayTools of={underlay} /> : <p className="small">Have a floor plan? Add it under Library to trace over it.</p>}
    </div>
  );
}

function UnderlayTools({ of: c }: { of: Contribution }) {
  const app = useApp();
  const u = c.underlay!;
  const set = (change: Partial<typeof u>) => void app.updateContribution(c.id, { underlay: { ...u, ...change } });
  const width = (c.details.pixels?.[0] ?? 1000) * u.scale;
  return (
    <div className="underlay-tools">
      <h3>Picture underneath</h3>
      <p className="small">{c.name}</p>
      <NumberField label="Real width of the picture" value={width} min={1} max={500} step={0.1} unit="m" onCommit={(w) => set({ scale: w / (c.details.pixels?.[0] ?? 1000) })} />
      <Slider label="Turn" value={Math.round((u.angle * 180) / Math.PI)} min={-180} max={180} step={1} format={(v) => `${v}°`} onCommit={(v) => set({ angle: (v * Math.PI) / 180 })} />
      <Slider label="Strength" value={u.opacity} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onCommit={(opacity) => set({ opacity })} />
      <Nudge onNudge={(x, y) => set({ u: u.u + x * 0.25, v: u.v + y * 0.25 })} />
    </div>
  );
}
