// Long journeys: streaming, unloading, the floating origin, and memory.
import { enter, manual, open, Report, screen } from './lib.mjs';

export async function stream(url) {
  const r = new Report('stream');
  const { browser, page, errors } = await open(url, { w: 240, h: 135 });
  await screen(page, 'menu'); await enter(page, '7'); await manual(page);
  const q = await page.evaluate(async () => {
    const T = window.T, s = T.s, g = T.game, log = [], h = (c) => { let k = 2166136261; for (const v of c.heights) k = Math.imul(k ^ Math.round(v * 1000), 16777619); return `${k}:${c.arch?.position.length}:${c.objects.map((o) => o.id)}`; };
    await T.go(32, 60, 0); await T.until(() => s.chunks.busy === 0 && !s.chunks.ready.length); T.draw();
    const before = h(s.chunks.get(0, 1).data);
    let gaps = 0, steps = 0, spent = 0;
    s.player.speedScale = 5; // cover ground quickly; physics is stepped as usual
    g.input.keys.add('KeyW'); g.input.keys.add('ShiftLeft');
    for (let leg = 0; leg < 8; leg++) {
      s.player.yaw = [0.6, 0.6, 0.6, 1.4, 1.4, 3.4, 3.4, 4.2][leg];
      for (let i = 0; i < 1500; i++) {
        const t = performance.now(); T.step(); spent += performance.now() - t; steps++;
        const b = s.player.body; if (s.chunks.ground(b.x, b.z) === null) gaps++;
        if (i % 6 === 0) await T.nap(1);
        // Walls are in the way at this speed: hop over them.
        if (i % 60 === 0 && s.player.pace < 6) s.player.teleport(b.x + Math.sin(s.player.yaw) * 14, b.y + 14, b.z + Math.cos(s.player.yaw) * 14);
        if (s.travel.interior) { s.travel.interior = null; s.applySpace(); }
      }
      T.draw(); globalThis.gc?.();
      const p = g.perf(), b = s.player.body;
      log.push({ x: Math.round(b.x), z: Math.round(b.z), chunks: p.chunks, geo: p.geometries, tex: p.textures, heap: Math.round(p.heap), ox: g.renderer.ox, near: Math.round(Math.max(Math.abs(b.x - g.renderer.ox), Math.abs(b.z - g.renderer.oz))) });
    }
    g.input.keys.clear(); s.player.speedScale = 1;
    const far = { ...T.pos() }, distance = s.state.stats.distance;
    await T.go(32, 60, 0); await T.until(() => s.chunks.busy === 0 && !s.chunks.ready.length); T.draw();
    return { log, gaps, steps, perStep: spent / steps, far, distance, same: before === h(s.chunks.get(0, 1).data), gen: s.chunks.stats, end: g.perf().geometries, save: JSON.stringify(s.serialize()).length };
  });
  console.log(q.log.map((l) => '       ' + JSON.stringify(l)).join('\n'));
  const geo = q.log.map((l) => l.geo), heap = q.log.map((l) => l.heap);
  r.ok(q.distance > 3000, 'a long journey was made', `${(q.distance / 1000).toFixed(1)} km, ${q.gen.generated} chunks built, ${q.gen.unloaded} unloaded`);
  r.ok(q.gaps === 0, 'there was always ground underfoot');
  r.ok(Math.max(...q.log.map((l) => l.chunks)) < 110 && q.gen.unloaded > 100, 'old chunks are unloaded');
  r.ok(Math.max(...geo) < 330 && geo.at(-1) < geo[1] * 1.6, 'GPU geometry stays bounded', geo);
  r.ok(Math.max(...heap.slice(3)) < Math.max(...heap.slice(0, 3)) + 160, 'heap does not keep growing', heap);
  r.ok(q.log.every((l) => l.near <= 1100) && q.log.some((l) => l.ox !== 0), 'the render origin follows the player');
  r.ok(q.same, 'the starting place is identical on return');
  r.ok(q.perStep < 4, 'simulation cost per frame', q.perStep.toFixed(2) + ' ms');
  r.ok(q.save < 3e6, 'save size', `${(q.save / 1024).toFixed(0)} KB`);
  const m = await page.evaluate(async () => {
    const T = window.T, g = T.game; const out = [];
    for (let i = 0; i < 5; i++) { g.openWorld({ id: 'x' + i, seed: 100 + i, seedText: 'x', temper: 'natural', timeFlows: true }, false); T.s = g.session; for (let k = 0; k < 400 && g.session.progress() < 1; k++) { g.session.stream(1 / 60); await T.nap(10); } T.draw(); out.push(g.perf().geometries); }
    return out;
  });
  r.ok(m[4] < m[0] * 1.5 + 20, 'opening world after world releases the previous one', m);
  r.ok(errors.length === 0, 'no errors in the console', errors.slice(0, 3));
  await browser.close();
  return r.end();
}
