/** Force-directed memory map. An edge is drawn only where the store holds a link. */
import React, { useEffect, useRef } from 'react';
import type { MemoryNeuron } from '../types';

interface Node { n: MemoryNeuron; x: number; y: number; vx: number; vy: number; r: number }

export function Graph({ items, selected, onSelect }: { items: MemoryNeuron[]; selected: string | null; onSelect: (id: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const sim = useRef({ nodes: new Map<string, Node>(), heat: 1, zoom: 1, px: 0, py: 0, hover: null as string | null, sel: selected, kick: () => undefined as void });
  sim.current.sel = selected;

  useEffect(() => {
    const s = sim.current, old = s.nodes;
    s.nodes = new Map(items.slice(0, 400).map((n, i) => {
      const o = old.get(n.id), a = i * 2.4, d = 16 * Math.sqrt(i + 1);
      return [n.id, { n, x: o?.x ?? Math.cos(a) * d, y: o?.y ?? Math.sin(a) * d, vx: 0, vy: 0, r: 4 + Math.min(7, Math.sqrt((n.synapseEdges?.length || 0) + (n.sources?.length || 1)) * 1.7) }];
    }));
    s.heat = 1;
    s.kick();
  }, [items]);
  useEffect(() => sim.current.kick(), [selected]);

  useEffect(() => {
    const c = ref.current!, g = c.getContext('2d')!, s = sim.current;
    let raf = 0;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const step = () => {
      const all = [...s.nodes.values()];
      for (let i = 0; i < all.length; i++) {
        const a = all[i];
        for (let j = i + 1; j < all.length; j++) {
          const b = all[j], dx = b.x - a.x || 0.1, dy = b.y - a.y || 0.1, d2 = dx * dx + dy * dy;
          if (d2 > 60_000) continue;
          const f = (2600 / (d2 + 60)) * s.heat, d = Math.sqrt(d2);
          a.vx -= (dx / d) * f; a.vy -= (dy / d) * f; b.vx += (dx / d) * f; b.vy += (dy / d) * f;
        }
        for (const e of a.n.synapseEdges || []) {
          const b = s.nodes.get(e.targetId);
          if (!b) continue;
          const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, f = (d - 120) * 0.012 * s.heat;
          a.vx += (dx / d) * f; a.vy += (dy / d) * f; b.vx -= (dx / d) * f; b.vy -= (dy / d) * f;
        }
        a.vx -= a.x * 0.003 * s.heat; a.vy -= a.y * 0.006 * s.heat;
      }
      for (const a of all) { a.x += a.vx = Math.max(-12, Math.min(12, a.vx * 0.82)); a.y += a.vy = Math.max(-12, Math.min(12, a.vy * 0.82)); }
      s.heat *= 0.985;
    };
    const draw = () => {
      const k = devicePixelRatio, w = c.clientWidth, h = c.clientHeight;
      if (c.width !== Math.round(w * k) || c.height !== Math.round(h * k)) (c.width = Math.round(w * k)), (c.height = Math.round(h * k));
      g.setTransform(k, 0, 0, k, 0, 0);
      g.clearRect(0, 0, w, h);
      g.translate(w / 2 + s.px, h / 2 + s.py);
      g.scale(s.zoom, s.zoom);
      const focus = s.hover || s.sel, near = new Set<string>(focus ? [focus, ...(s.nodes.get(focus)?.n.synapses || [])] : []);
      for (const a of s.nodes.values())
        for (const e of a.n.synapseEdges || []) {
          const b = s.nodes.get(e.targetId);
          if (!b || (a.n.id > b.n.id && b.n.synapses.includes(a.n.id))) continue;
          const lit = !focus || a.n.id === focus || b.n.id === focus, clash = e.relation === 'contradicts';
          g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y);
          g.setLineDash(clash ? [5, 4] : []);
          g.strokeStyle = clash ? '#f0b464' : e.basis === 'user' || e.basis === 'model' ? '#6cc7f0' : '#4b5663';
          g.globalAlpha = lit ? 0.85 : 0.15; g.lineWidth = 1.2; g.stroke();
        }
      g.setLineDash([]);
      const names = [...s.nodes.values()].sort((a, b) => b.r - a.r).slice(0, Math.round(16 * s.zoom)).map((n) => n.n.id), taken: number[][] = [...s.nodes.values()].map((n) => [n.x - n.r, n.y - n.r, n.x + n.r, n.y + n.r]);
      for (const a of [...s.nodes.values()].sort((x, y) => Number(near.has(y.n.id)) - Number(near.has(x.n.id)) || y.r - x.r)) {
        const lit = !focus || near.has(a.n.id), on = a.n.id === s.sel;
        g.globalAlpha = lit ? 1 : 0.25;
        g.beginPath(); g.arc(a.x, a.y, a.r, 0, 7);
        g.fillStyle = on ? '#e7ebf0' : a.n.origin === 'user' ? '#86d3ac' : '#6cc7f0'; g.fill();
        g.lineWidth = 2; g.strokeStyle = '#131619'; g.stroke();
        if (!near.has(a.n.id) && !names.includes(a.n.id)) continue;
        g.font = `500 ${12 / Math.max(0.8, s.zoom)}px "Spidar Sans", system-ui`;
        const t = a.n.title.length > 30 ? a.n.title.slice(0, 29) + '…' : a.n.title, w2 = g.measureText(t).width, bx = [a.x + a.r + 5, a.y - 7, a.x + a.r + 5 + w2, a.y + 7];
        if (taken.some((q) => q[0] < bx[2] && q[2] > bx[0] && q[1] < bx[3] && q[3] > bx[1])) continue;
        taken.push(bx);
        g.fillStyle = '#c4ccd6'; g.textBaseline = 'middle'; g.fillText(t, bx[0], a.y);
      }
      g.globalAlpha = 1;
    };
    const loop = () => {
      if (still) for (let i = 0; i < 300 && s.heat > 0.03; i++) step();
      else if (s.heat > 0.03) step();
      draw();
      raf = s.heat > 0.03 ? requestAnimationFrame(loop) : 0;
    };
    s.kick = () => void (raf ||= requestAnimationFrame(loop));
    s.kick();
    const ro = new ResizeObserver(() => s.kick());
    ro.observe(c);

    const at = (e: MouseEvent) => {
      const r = c.getBoundingClientRect();
      return { x: (e.clientX - r.left - r.width / 2 - s.px) / s.zoom, y: (e.clientY - r.top - r.height / 2 - s.py) / s.zoom };
    };
    const pick = (e: MouseEvent) => {
      const p = at(e);
      return [...s.nodes.values()].find((n) => Math.hypot(n.x - p.x, n.y - p.y) < n.r + 7 / s.zoom) || null;
    };
    let drag: { node: Node | null; x: number; y: number; moved: boolean } | null = null;
    const down = (e: PointerEvent) => { drag = { node: pick(e), x: e.clientX, y: e.clientY, moved: false }; c.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => {
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) < 4) return;
        drag.moved = true; drag.x = e.clientX; drag.y = e.clientY;
        if (drag.node) { drag.node.x += dx / s.zoom; drag.node.y += dy / s.zoom; s.heat = Math.max(s.heat, 0.12); } else { s.px += dx; s.py += dy; }
        return s.kick();
      }
      const h = pick(e)?.n.id || null;
      if (h !== s.hover) { s.hover = h; c.style.cursor = h ? 'pointer' : ''; s.kick(); }
    };
    const up = () => { if (drag && !drag.moved) onSelect(drag.node?.n.id || null); drag = null; };
    const wheel = (e: WheelEvent) => { e.preventDefault(); s.zoom = Math.max(0.3, Math.min(4, s.zoom * Math.exp(-e.deltaY * 0.0015))); s.kick(); };
    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('wheel', wheel, { passive: false });
    return () => { cancelAnimationFrame(raf); raf = 0; ro.disconnect(); s.kick = () => undefined; c.removeEventListener('pointerdown', down); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('wheel', wheel); };
  }, []);
  return <canvas ref={ref} role="img" aria-label={`Map of ${items.length} memory items. The list view has the same content.`} />;
}
