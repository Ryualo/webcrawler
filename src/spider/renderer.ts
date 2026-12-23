/** Draws a SpiderBody as SVG by updating attributes in place. */
import type { Pose } from './behavior';
import type { SpiderBody, Vec } from './body';

const NS = 'http://www.w3.org/2000/svg';
const f = (n: number) => n.toFixed(1);

const mix = (a: number[], b: number[], t: number) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`;
const CYAN = [125, 211, 252], DEEP = [78, 160, 204], AMBER = [251, 191, 96], PALE = [214, 240, 255];

export class SpiderRenderer {
  readonly svg: SVGSVGElement;
  private legs: { shadow: SVGPathElement; edge: SVGPathElement; femur: SVGPathElement; shin: SVGPathElement; toe: SVGPathElement; knee: SVGCircleElement; pulse: SVGCircleElement }[] = [];
  private body: SVGGElement;
  private head: SVGGElement;
  private abdomen: SVGGElement;
  private core: SVGPolygonElement;
  private aura: SVGCircleElement;
  private palps: SVGPathElement[] = [];
  private eyes: SVGCircleElement[] = [];
  private detailed = true;

  constructor(doc: Document) {
    const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) => {
      const e = doc.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
      parent?.appendChild(e);
      return e;
    };
    this.svg = el('svg', { width: 1, height: 1, fill: 'none', 'aria-hidden': 'true' });
    this.svg.style.cssText = 'position:absolute;left:0;top:0;overflow:visible;pointer-events:none';
    const defs = el('defs', {}, this.svg);
    const g = el('radialGradient', { id: 'spidar-aura' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#7dd3fc', 'stop-opacity': 0.5 }, g);
    el('stop', { offset: '100%', 'stop-color': '#0b1220', 'stop-opacity': 0 }, g);
    this.aura = el('circle', { r: 40, fill: 'url(#spidar-aura)' }, this.svg);
    const line = { 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    // A dark edge under a light core keeps the legs readable on white and on black pages.
    const under = el('g', {}, this.svg), over = el('g', {}, this.svg);
    for (let i = 0; i < 8; i++)
      this.legs.push({
        shadow: el('path', { ...line, stroke: '#05080f', 'stroke-width': 3, 'stroke-opacity': 0.16 }, under),
        edge: el('path', { ...line, stroke: '#0c1322', 'stroke-width': 4.8 }, over),
        femur: el('path', { ...line, 'stroke-width': 2.7 }, over),
        shin: el('path', { ...line, 'stroke-width': 1.9 }, over),
        toe: el('path', { ...line, 'stroke-width': 1.2 }, over),
        knee: el('circle', { r: 2, fill: '#0c1322', 'stroke-width': 1.1 }, over),
        pulse: el('circle', { r: 1.7, fill: '#e0f7ff', opacity: 0 }, over)
      });
    this.body = el('g', {}, this.svg);
    this.abdomen = el('g', {}, this.body);
    const shell = { fill: '#0c1322', stroke: '#bfe6fb', 'stroke-width': 1.3, 'stroke-linejoin': 'round' };
    el('polygon', { points: '0,-32 8.5,-24 7.5,-8 0,-3 -7.5,-8 -8.5,-24', ...shell }, this.abdomen);
    el('path', { d: 'M0-32V-3M-8.5-24H8.5M-7.9-15H7.9', stroke: '#5bb8e6', 'stroke-opacity': 0.55, 'stroke-width': 0.8 }, this.abdomen);
    this.core = el('polygon', { points: '0,-27 4,-19 0,-10 -4,-19', stroke: '#e0f2fe', 'stroke-width': 0.7 }, this.abdomen);
    this.head = el('g', {}, this.body);
    for (const s of [-1, 1]) this.palps.push(el('path', { stroke: '#bfe6fb', 'stroke-width': 1.2, ...line, 'data-s': s }, this.head));
    el('polygon', { points: '-5.5,-3 5.5,-3 8,4 4.5,12.5 0,15.5 -4.5,12.5 -8,4', ...shell }, this.head);
    el('path', { d: 'M-5.5-3L4.5 12.5M5.5-3L-4.5 12.5', stroke: '#5bb8e6', 'stroke-opacity': 0.45, 'stroke-width': 0.7 }, this.head);
    for (const [x, y, r] of [[-2.2, 11, 1.5], [2.2, 11, 1.5], [-4.6, 8.6, 1], [4.6, 8.6, 1]]) this.eyes.push(el('circle', { cx: x, cy: y, r }, this.head));
  }

  setDetail(high: boolean) {
    this.detailed = high;
    this.aura.style.display = high ? '' : 'none';
    for (const l of this.legs) for (const e of [l.shadow, l.pulse]) e.style.display = high ? '' : 'none';
  }

  /** `look` is the head angle relative to the body, in radians. */
  draw(b: SpiderBody, pose: Pose, look: number, time: number, fade: number) {
    const { x, y } = b.pos;
    this.svg.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0)`;
    this.svg.style.opacity = (pose.opacity * fade).toFixed(2);
    const main = mix(CYAN, AMBER, pose.alert), rel = (p: Vec) => `${f(p.x - x)},${f(p.y - y)}`;
    const breath = Math.sin(time * Math.PI * 2 * pose.breathHz) * pose.breathAmp;
    const shade = mix(DEEP, AMBER, pose.alert * 0.7), pale = mix(PALE, AMBER, pose.alert);
    b.legs.forEach((l, i) => {
      const e = this.legs[i], foot = l.tip, touching = Boolean(l.reach) && !l.swinging;
      const H = rel(l.hip), K = rel(l.knee), A = rel(l.ankle), F = rel(foot);
      e.edge.setAttribute('d', `M${H}L${K}L${A}L${F}`);
      e.femur.setAttribute('d', `M${H}L${K}`);
      e.femur.setAttribute('stroke', shade);
      e.shin.setAttribute('d', `M${K}L${A}`);
      e.shin.setAttribute('stroke', main);
      e.toe.setAttribute('d', `M${A}L${F}`);
      e.toe.setAttribute('stroke', touching ? '#38bdf8' : pale);
      e.toe.setAttribute('stroke-width', touching ? '2.4' : '1.2');
      e.knee.setAttribute('cx', f(l.knee.x - x));
      e.knee.setAttribute('cy', f(l.knee.y - y));
      e.knee.setAttribute('stroke', main);
      if (!this.detailed) return;
      // The shadow lies on the page: it leaves the foot as the leg lifts.
      const o = 3 + l.lift * 7;
      e.shadow.setAttribute('d', `M${f(l.hip.x - x)},${f(l.hip.y - y + 5)}L${f(l.knee.x - x)},${f(l.knee.y - y + 9)}L${f(l.ankle.x - x)},${f(l.ankle.y - y + 5 + l.lift * 7)}L${f(foot.x - x)},${f(foot.y - y + o)}`);
      if (pose.draw > 0.05) {
        const t = 1 - ((time * 0.9 + i * 0.125) % 1);
        const [p, q, u] = t > 0.6 ? [l.ankle, foot, (t - 0.6) / 0.4] : t > 0.3 ? [l.knee, l.ankle, (t - 0.3) / 0.3] : [l.hip, l.knee, t / 0.3];
        e.pulse.setAttribute('cx', f(p.x + (q.x - p.x) * u - x));
        e.pulse.setAttribute('cy', f(p.y + (q.y - p.y) * u - y));
        e.pulse.setAttribute('opacity', f(pose.draw));
      } else e.pulse.setAttribute('opacity', '0');
    });
    const sway = Math.sin(b.phase * Math.PI * 2) * b.effort;
    const scale = 1 - pose.crouch * 0.07;
    this.body.setAttribute('transform', `translate(${f(b.offset.x)},${f(b.offset.y)}) rotate(${f((b.heading * 180) / Math.PI)}) translate(${f(sway * 1.3)},0) scale(${scale.toFixed(3)})`);
    this.abdomen.setAttribute('transform', `rotate(${f(-sway * 5)},0,-3) translate(0,-3) scale(${(1 + breath * 0.035).toFixed(3)},${(1 + breath * 0.045).toFixed(3)}) translate(0,3)`);
    this.head.setAttribute('transform', `rotate(${f((look * 180) / Math.PI)})`);
    this.core.setAttribute('fill', main);
    this.core.setAttribute('fill-opacity', f(0.15 + pose.glow * 0.5 + breath * 0.06));
    if (this.detailed) this.aura.setAttribute('opacity', f(pose.glow * 0.8 + breath * 0.05));
    this.palps.forEach((p, i) => {
      const s = i ? 1 : -1, w = Math.sin(time * (3 + b.effort * 9) + i * Math.PI) * (0.6 + b.effort * 2.4 + pose.tap * 2);
      p.setAttribute('d', `M${s * 3.6},12L${s * 8},18.5L${f(s * 5.5 + w * 0.4)},${f(25 + w)}`);
    });
    for (const e of this.eyes) {
      e.setAttribute('fill', main);
      e.setAttribute('fill-opacity', f(0.15 + pose.eyes * 0.85));
    }
  }
}
