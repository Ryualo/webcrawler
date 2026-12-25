import { useMemo } from 'react';
import type { Polygon } from '@/core/types';
import { ringsOf } from '@/core/polygon';
import { roomInfo } from '@/interior/types';
import { useApp, useAppState } from './context';

/** SVG path of a polygon on a plan, where v points up the page. */
export const planPath = (p: Polygon) => ringsOf(p).map((r) => `M${r.map(([u, v]) => `${u.toFixed(2)} ${(-v).toFixed(2)}`).join('L')}Z`).join('');

export function planBox(p: Polygon, pad: number): [number, number, number, number] {
  const us = p.outer.map((q) => q[0]);
  const vs = p.outer.map((q) => -q[1]);
  const [x, y] = [Math.min(...us) - pad, Math.min(...vs) - pad];
  return [x, y, Math.max(...us) + pad - x, Math.max(...vs) + pad - y];
}

/** Where you are on the floor. */
export function MiniPlan() {
  const app = useApp();
  const { spec, model, floor, walk } = useAppState((s) => ({ spec: s.area?.specs[s.openId ?? ''], model: s.interiors[s.openId ?? ''], floor: s.walk?.floor ?? 0, walk: s.walk }));
  const derived = useMemo(() => (spec && model ? app.derive(spec, model, floor) : null), [app, spec, model, floor]);
  const plan = useMemo(
    () =>
      derived && (
        <>
          {derived.rooms.map((r) => (
            <path key={r.id} d={planPath(r.polygon)} fill={roomInfo(r.type).tint} />
          ))}
          {derived.walls.map((w, i) => (
            <line key={i} x1={w.a[0]} y1={-w.a[1]} x2={w.b[0]} y2={-w.b[1]} />
          ))}
        </>
      ),
    [derived],
  );
  const me = walk && app.planPosition();
  if (!spec || !plan) return null;
  const box = planBox(spec.footprint, 0.6);
  const r = Math.max(box[2], box[3]) * 0.032;
  return (
    <svg className="mini-plan" viewBox={box.join(' ')} aria-hidden>
      <path className="shell" d={planPath(spec.footprint)} fillRule="evenodd" />
      {plan}
      {me && (
        <g transform={`translate(${me.at[0]} ${-me.at[1]}) rotate(${me.heading})`}>
          <path className="me" d={`M0 ${-r * 1.7}L${r} ${r}L0 ${r * 0.45}L${-r} ${r}Z`} />
        </g>
      )}
    </svg>
  );
}
