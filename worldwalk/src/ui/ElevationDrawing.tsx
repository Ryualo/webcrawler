import { useMemo } from 'react';
import type { BuildingSpec } from '@/reconstruction/spec';

const W = 300;
const H = 190;

/**
 * The building's long side as a measured drawing. Solid lines are recorded values,
 * dashed ones are assumptions, so what is known and what is guessed can be seen at a glance.
 */
export function ElevationDrawing({ spec, floor, onFloor }: { spec: BuildingSpec; floor?: number | null; onFloor?: (i: number) => void }) {
  const d = useMemo(() => {
    const us = spec.footprint.outer.map((p) => p[0]);
    const width = Math.max(...us) - Math.min(...us);
    const total = Math.max(spec.height.value, 1);
    const k = Math.min((W - 90) / width, (H - 42) / total);
    const w = Math.max(24, width * k);
    const x0 = 26 + (W - 90 - w) / 2;
    const y = (z: number) => H - 24 - z * k;
    return { w, x0, x1: x0 + w, y, width, total };
  }, [spec]);
  const { x0, x1, y, w } = d;
  const mid = (x0 + x1) / 2;
  const ridge = y(spec.height.value);
  const eave = y(spec.eave);
  const roof =
    spec.roof.shape === 'flat' || spec.roof.height < 0.3
      ? null
      : spec.roof.shape === 'round' || spec.roof.shape === 'dome'
        ? `M${x0} ${eave}Q${mid} ${2 * ridge - eave} ${x1} ${eave}`
        : spec.roof.shape === 'skillion'
          ? `M${x0} ${eave}L${x1} ${ridge}V${eave}`
          : spec.roof.axis === 'u'
            ? `M${x0} ${eave}L${x0 + (spec.roof.shape === 'gabled' ? 0 : w * 0.18)} ${ridge}H${x1 - (spec.roof.shape === 'gabled' ? 0 : w * 0.18)}L${x1} ${eave}`
            : `M${x0} ${eave}L${mid} ${ridge}L${x1} ${eave}`;
  const dash = (basis: string) => (basis === 'assumed' ? '4 3' : undefined);
  const line = (basis: string) => `line-${basis}`;
  const pick = !!onFloor;
  return (
    <svg className="elevation" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Drawing: ${spec.floors.length} floors, ${spec.height.value.toFixed(1)} metres tall, height ${spec.height.basis}`}>
      <line className="ground" x1="0" x2={W} y1={y(0)} y2={y(0)} />
      {spec.floors.map((f) => (
        <g key={f.index} className={`storey ${floor === f.index ? 'on' : ''} ${pick ? 'pick' : ''}`} onClick={pick ? () => onFloor(f.index) : undefined}>
          <rect x={x0} y={y(f.elevation + f.height)} width={w} height={Math.max(1, y(f.elevation) - y(f.elevation + f.height))} />
          {f.index > 0 && <line className={line(spec.floorCount.basis)} strokeDasharray={dash(spec.floorCount.basis)} x1={x0} x2={x1} y1={y(f.elevation)} y2={y(f.elevation)} />}
        </g>
      ))}
      <path className={`outline ${line(spec.height.basis)}`} strokeDasharray={dash(spec.height.basis)} d={`M${x0} ${y(spec.minHeight)}V${eave}${roof ? '' : `H${x1}`}M${x1} ${eave}V${y(spec.minHeight)}${spec.minHeight ? `H${x0}` : ''}`} />
      {roof && <path className={`outline ${line(spec.roofShape.basis)}`} strokeDasharray={dash(spec.roofShape.basis)} d={roof} />}
      <g className="dimension">
        <path d={`M${x1 + 8} ${ridge}H${x1 + 20}M${x1 + 8} ${y(0)}H${x1 + 20}`} />
        <line className={line(spec.height.basis)} strokeDasharray={dash(spec.height.basis)} x1={x1 + 14} x2={x1 + 14} y1={ridge} y2={y(0)} />
        <text x={x1 + 22} y={(ridge + y(0)) / 2 + 4}>
          {spec.height.basis === 'documented' ? '' : '≈ '}
          {spec.height.value.toFixed(1)} m
        </text>
        <path d={`M${x0} ${H - 18}V${H - 6}M${x1} ${H - 18}V${H - 6}M${x0} ${H - 12}H${x1}`} />
        <text className="below" x={mid} y={H - 9}>
          {d.width.toFixed(1)} m
        </text>
      </g>
    </svg>
  );
}
