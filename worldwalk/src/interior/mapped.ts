import type { LocalFrame } from '@/core/geo';
import { cleanPolygon, dist, lerpPt, mapPolygon, pointSegment, polygonArea, ringsOf } from '@/core/polygon';
import type { Polygon, Pt } from '@/core/types';
import type { IndoorArea, IndoorMap } from '@/data/providers';
import { toScenePolygon } from '@/reconstruction/engine';
import { toBuilding, type BuildingSpec, type FloorSpec } from '@/reconstruction/spec';
import { labelPoint } from './derive';
import { DEFAULT_PREFERENCES, DOOR_HEIGHT, roomInfo, SLAB, WALL, type DerivedFloor, type InteriorModel, type MappedFloor, type RoomType, type WallRun } from './types';

const KIND: Record<IndoorArea['kind'], RoomType> = { room: 'office', corridor: 'corridor', area: 'hall', wall: 'void', stairs: 'stairs', elevator: 'elevator' };

/** Builds an interior from indoor map data. Geometry is what was mapped; heights are still assumed. */
export function interiorFromMap(spec: BuildingSpec, map: IndoorMap, frame: LocalFrame): InteriorModel {
  const levels = [...new Set(map.areas.map((a) => a.level))].filter((l) => l >= 0 && Number.isInteger(l) && l < spec.floors.length).sort((a, b) => a - b);
  const mapped: Record<number, MappedFloor> = {};
  for (const level of levels) {
    const rooms: MappedFloor['rooms'] = [];
    for (const a of map.areas) {
      if (a.level !== level) continue;
      const scene = cleanPolygon(toScenePolygon(a.polygon, frame), 0.04, 0.01);
      if (scene) rooms.push({ id: a.id, name: a.name, type: KIND[a.kind], polygon: mapPolygon(scene, (p) => toBuilding(spec.frame, p)) });
    }
    mapped[level] = { rooms, doors: map.doors.filter((d) => d.level === level).map((d) => toBuilding(spec.frame, frame.toLocal(d.position))) };
  }
  const outside = map.areas.filter((a) => a.level < 0 || a.level >= spec.floors.length).length;
  return {
    buildingId: spec.id, classification: 'contributed', source: map.source, attribution: map.attribution, category: spec.category.value,
    preferences: DEFAULT_PREFERENCES, seed: 0, core: { stairs: null, elevator: null }, floors: {}, mapped,
    notes: [
      'Room outlines come from people mapping this building. They have not been independently checked.',
      ...(outside ? [`${outside} mapped areas lie on levels this model does not have.`] : []),
    ],
  };
}

export function deriveMapped(floor: MappedFloor | undefined, spec: FloorSpec): DerivedFloor {
  const rooms = (floor?.rooms ?? []).map((r) => ({
    id: r.id, cellId: r.id, type: r.type, name: r.name ?? roomInfo(r.type).label, polygon: r.polygon, area: polygonArea(r.polygon), centre: labelPoint(r.polygon), accessible: true,
  }));
  return {
    index: spec.index, elevation: spec.elevation, height: spec.height, rooms, walls: wallsOf(floor, spec.height), slabHoles: [], ceilingHoles: [],
    lights: rooms.filter((r) => r.type !== 'void').map((r) => r.centre), items: [],
    issues: floor ? [] : ['Nobody has mapped this level yet.'],
  };
}

/** Room outlines become walls once, even where two rooms share one, with gaps at mapped doors. */
function wallsOf(floor: MappedFloor | undefined, height: number): WallRun[] {
  if (!floor) return [];
  const walls: WallRun[] = [];
  const mid = new Map<string, Pt>();
  const open = (p: { type: RoomType; polygon: Polygon }) => p.type === 'hall'; // indoor=area has no walls
  for (const room of floor.rooms) {
    if (open(room)) continue;
    for (const ring of ringsOf(room.polygon)) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        if (dist(a, b) < 0.1) continue;
        const m = lerpPt(a, b, 0.5);
        const key = `${Math.round(m[0] / 0.25)},${Math.round(m[1] / 0.25)}`;
        if (mid.has(key)) continue;
        mid.set(key, m);
        walls.push({ a, b, thickness: WALL, openings: [] });
      }
    }
  }
  const h = Math.min(DOOR_HEIGHT, height - SLAB - 0.08);
  floor.doors.forEach((d, i) => {
    for (const w of walls) {
      const hit = pointSegment(d, w.a, w.b);
      const length = dist(w.a, w.b);
      if (hit.d > 0.25 || length < 1) continue;
      w.openings.push({ doorId: `m${i}`, offset: Math.max(0.5, Math.min(length - 0.5, hit.t * length)), width: 0.9, height: h, kind: 'opening' });
      w.openings.sort((x, y) => x.offset - y.offset);
    }
  });
  return walls;
}
