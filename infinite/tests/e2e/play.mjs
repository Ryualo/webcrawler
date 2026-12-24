// Movement, collision, interaction, passages and anomalies, driven step by step.
import { enter, manual, open, Report, screen } from './lib.mjs';

export async function play(url) {
  const r = new Report('play');
  const { browser, page, errors } = await open(url);
  await screen(page, 'menu');
  await enter(page, '7');
  await manual(page);
  const ev = (f, a) => page.evaluate(f, a);

  let q = await ev(async () => { const T = window.T; await T.go(32, 56.5, Math.PI); const a = T.pos(); await T.hold(['KeyW'], 1.5); const b = T.pos(); await T.hold([], 0.8); const c = T.pos(), v = T.s.player.speed; await T.hold(['KeyW', 'ShiftLeft'], 0.01); return { w: a.z - b.z, x: Math.abs(a.x - b.x), v, glide: b.z - c.z }; });
  r.ok(q.w > 4 && q.w < 6 && q.x < 0.1, 'W walks straight ahead at walking pace', q.w.toFixed(2) + ' m in 1.5 s');
  r.ok(q.v < 0.05 && q.glide < 0.8, 'releasing the key eases to a stop', q.glide.toFixed(2) + ' m');
  q = await ev(async () => { const T = window.T; await T.go(32, 62, 0); const a = T.pos(); T.game.input.keys.add('KeyD'); T.step(60); T.game.input.keys.clear(); const b = T.pos(); T.step(60); const c = T.pos(); T.game.input.keys.add('KeyS'); T.step(60); T.game.input.keys.clear(); return { d: b.x - a.x, s: T.pos().z - c.z }; });
  r.ok(q.d < -2.5, 'D strafes to the right of the view', q.d.toFixed(2)); r.ok(q.s < -2, 'S walks backwards', q.s.toFixed(2));
  q = await ev(async () => { const T = window.T; const run = async (k) => { await T.go(120, 60, 0); const a = T.pos(); await T.hold(k, 1.5); const b = T.pos(); return Math.hypot(b.x - a.x, b.z - a.z); }; return { w: await run(['KeyW']), s: await run(['KeyW', 'ShiftLeft']) }; });
  r.ok(q.s > q.w * 1.6, 'Shift sprints', `${q.w.toFixed(1)} m against ${q.s.toFixed(1)} m`);
  q = await ev(async () => { const T = window.T; await T.go(32, 56, 0); const y = T.pos().y; T.game.input.keys.add('Space'); T.step(2); T.game.input.keys.clear(); let top = 0; for (let i = 0; i < 60; i++) { T.step(); top = Math.max(top, T.pos().y - y); } return { top, back: T.pos().y - y, g: T.pos().grounded }; });
  r.ok(q.top > 0.7 && q.top < 1.3 && q.g && Math.abs(q.back) < 0.1, 'Space jumps and gravity brings you back', q.top.toFixed(2) + ' m');
  q = await ev(async () => { const T = window.T; const y0 = T.s.player.yaw, p0 = T.s.player.pitch; T.game.input.locked = true; document.dispatchEvent(new MouseEvent('mousemove', { movementX: 100, movementY: -50 })); T.step(); const a = [T.s.player.yaw - y0, T.s.player.pitch - p0]; T.s.player.sensitivity = 2; document.dispatchEvent(new MouseEvent('mousemove', { movementX: 100, movementY: 0 })); T.step(); const b = T.s.player.yaw - y0 - a[0]; T.s.player.sensitivity = 1; for (let i = 0; i < 60; i++) { document.dispatchEvent(new MouseEvent('mousemove', { movementX: 0, movementY: -300 })); T.step(); } return { a, b, pitch: T.s.player.pitch }; });
  r.ok(q.a[0] < 0 && q.a[1] > 0, 'mouse turns right and up'); r.ok(Math.abs(q.b / q.a[0] - 2) < 0.01, 'sensitivity scales the turn'); r.ok(q.pitch < Math.PI / 2, 'looking up stops before the vertical', q.pitch.toFixed(2));

  // The aperture wall behind the pool is solid beside its opening, and open in the middle.
  q = await ev(async () => { const T = window.T; await T.go(23, 14, Math.PI); await T.hold(['KeyW'], 5); const a = T.pos(); return a; });
  r.ok(q.z > 7 && q.z < 11, 'a concrete wall stops the player', `z ${q.z.toFixed(2)}, wall at 8`);
  q = await ev(async () => { const T = window.T, s = T.s; let bad = 0, low = 0, n = 0; for (const [x, z, yaw] of [[32, 60, 0.4], [-60, 40, 2.2], [-220, -150, 1], [330, -130, 4], [40, -300, 3.1], [30, 330, 0.7]]) { await T.go(x, z, yaw); for (let k = 0; k < 6; k++) { s.player.yaw += 0.9; await T.hold(['KeyW', 'ShiftLeft', ...(k % 2 ? ['Space'] : [])], 1); const p = T.pos(), g = s.chunks.ground(p.x, p.z); n++; if (![p.x, p.y, p.z].every(Number.isFinite)) bad++; if (g !== null && p.y < g - 0.3) low++; } } return { bad, low, n }; });
  r.ok(q.bad === 0 && q.low === 0, 'running through every region never falls through the ground', q);

  // Things to touch.
  q = await ev(async () => { const T = window.T, s = T.s; await T.go(32, 58, Math.PI); const o = s.chunks.get(0, 0).data.objects.find((k) => k.kind === 'note'); s.player.teleport(o.x, 0.6, o.z + 1.5, Math.PI, -0.75); T.step(30); const t = s.target; s.interact(); const a = T.get().reading, n = s.state.found.length; T.set({ reading: null }); return { t: t?.title, verb: t?.verb, a, n }; });
  r.ok(q.t === 'A note' && q.a?.text.includes('awake'), 'aiming at the first note prompts and opens it', `${q.verb}: ${q.t}`); r.ok(q.n === 1, 'it is kept in the journal');
  q = await ev(async () => { const T = window.T, s = T.s; const o = s.chunks.get(0, 0).data.objects.find((k) => k.kind === 'bench'); s.player.teleport(o.x + Math.sin(o.yaw) * 1.6, o.y + 0.1, o.z + Math.cos(o.yaw) * 1.6, o.yaw + Math.PI, -0.5); T.step(30); const t = s.target?.title; s.interact(); T.step(90); const sat = s.isSeated, h = T.game.renderer.camera.position.y; const t0 = T.game.renderer.env.time; T.step(60 * 12); const passed = T.game.renderer.env.time - t0; await T.hold(['KeyW'], 0.6); T.step(60); return { t, sat, h, up: !s.isSeated, h2: T.game.renderer.camera.position.y, passed }; });
  r.ok(q.t === 'A bench' && q.sat && q.up && q.h2 > q.h + 0.2, 'a bench can be sat on and left', `eye ${q.h.toFixed(2)} then ${q.h2.toFixed(2)}`);
  r.ok(q.passed > 0.3, 'time passes faster while sitting', `${(q.passed * 60).toFixed(0)} min in 12 s`);

  // Doors and passages.
  q = await ev(async () => { const T = window.T, s = T.s; await T.go(48, 96, 0); const p = T.door('b:0,1:0'); s.player.teleport(p.x - Math.sin(p.yaw) * 2.5, p.y + 0.1, p.z - Math.cos(p.yaw) * 2.5, p.yaw, 0); await T.hold(['KeyW'], 1.5); const b = T.pos(), closed = Math.hypot(b.x - p.x, b.z - p.z); const t = s.target; s.interact(); const opening = s.doors.get(p.id).target; T.game.session.interiors.prepare('i:0,1'); return { closed, t: t?.verb, opening }; });
  r.ok(q.closed > 0.3, 'a closed door blocks the way', q.closed.toFixed(2) + ' m short'); r.ok(q.t === 'Open' && q.opening === 1, 'E opens it');
  q = await ev(() => window.T.through(window.T.door('b:0,1:0')));
  r.ok(q.done && q.to === 'i:0,1', 'the passage leads inside', q);
  q = await ev(async () => { const T = window.T, s = T.s, d = s.travel.current().data; const a = s.travel.find('i:0,1#1'); return { rooms: d.rooms.length, res: await T.through(a) }; });
  r.ok(q.res.done && q.res.to === null, 'the far door leads out again', q.res);
  q = await ev(async () => { const T = window.T, s = T.s, b = T.pos(), e = T.door('b:0,1:1'); return { d: Math.hypot(b.x - e.x, b.z - e.z), g: b.y - s.chunks.ground(b.x, b.z) }; });
  r.ok(q.d < 9 && Math.abs(q.g) < 1.6, 'and arrives behind the same building', q);

  // Loop: the way out leads back in, and the room has changed.
  q = await ev(async () => { const T = window.T, s = T.s; await T.through(T.door('b:0,1:0')); s.state.interiors['i:0,1'].t = 60; const before = s.memory.interiorMods('i:0,1').variant; const rec = s.provoke('loop'); await T.until(() => s.interiors.prepare('i:0,1', 1)); const res = await T.through(s.travel.find('i:0,1#1')); const after = s.memory.interiorMods('i:0,1').variant; const out = await T.through(s.travel.find('i:0,1#1')); return { rec: !!rec, res, before, after, out }; });
  r.ok(q.rec && q.res.done && q.res.to === 'i:0,1' && q.after === q.before + 1, 'LOOP: leaving a room returns you to an altered version of it', { variant: [q.before, q.after] });
  r.ok(q.out.done && q.out.to === null, 'the second attempt to leave succeeds');

  // Contradiction: another building's door opens onto the room already known; its front door leads home.
  q = await ev(async () => { const T = window.T, s = T.s; const [cx, cz] = [-3, 0]; await T.go(cx * 64 + 32, cz * 64 + 2, 0); s.state.links[`b:${cx},${cz}:0`] = undefined; delete s.state.links[`b:${cx},${cz}:0`]; const rec = s.provoke('contradiction'); const from = Object.keys(s.state.links).find((k) => k.startsWith('b:')); if (!rec || !from) return { rec }; const c = from.split(':')[1].split(',').map(Number); await T.go(c[0] * 64 + 32, c[1] * 64 + 2, 0); const inn = await T.through(T.door(from)); const back = await T.through(s.travel.find('i:0,1#0')); const at = T.pos(); return { rec: true, from, inn, back, chunk: [Math.floor(at.x / 64), Math.floor(at.z / 64)] }; });
  r.ok(q.rec && q.inn?.to === 'i:0,1', 'CONTRADICTION: a different building contains the same room', q.from); r.ok(q.back?.done && q.chunk.join() === '0,1', 'and its front door comes out somewhere else', q.chunk);

  // History-driven changes, applied only where nobody is looking.
  q = await ev(async () => {
    const T = window.T, s = T.s, out = {};
    for (const [x, z] of [[-1, 0], [-1, -1], [1, 1], [1, -1], [2, -2], [2, 1], [0, -1], [0, 0], [-1, 0], [-1, -1], [1, 1], [1, -1]]) { await T.go(x * 64 + 32, z * 64 + 58, Math.PI); for (let i = 0; i < 5; i++) { s.player.yaw += 1.25; await T.hold([], 0.5); } }
    s.state.stats.play += 300; await T.go(32, 58, Math.PI); s.state.stats.play += 100; T.step(5);
    const look = (cx, cz) => { const c = s.chunks.get(cx, cz); return c ? { o: c.data.objects.length, s: c.data.structures.length, v: c.data.arch?.position.length ?? 0, t: Array.from(c.data.trees).reduce((a, b) => a + b, 0) } : null; };
    for (const t of ['displacement', 'tree', 'feature', 'reconstruction', 'expansion', 'approach', 'duplication', 'absence']) {
      const snap = new Map([...s.chunks.values()].map((c) => [c.data.cx + ',' + c.data.cz, look(c.data.cx, c.data.cz)]));
      const rec = s.provoke(t);
      if (!rec) { out[t] = null; continue; }
      let changed = null;
      if (rec.cx !== undefined && !rec.source.startsWith('i:')) {
        await T.until(() => s.chunks.busy === 0, 8000);
        for (let k = 0; k < 8; k++) { s.player.yaw += 0.8; T.step(10); }
        const a = snap.get(rec.cx + ',' + rec.cz), b = look(rec.cx, rec.cz);
        changed = !a || !b ? 'not loaded' : JSON.stringify(a) !== JSON.stringify(b);
      }
      out[t] = { source: rec.source, changed };
    }
    return out;
  });
  for (const [t, v] of Object.entries(q)) r.ok(v && v.changed !== false, t.toUpperCase() + ' uses something the player has seen', v ?? 'nothing suitable');
  q = await ev(async () => { const T = window.T, s = T.s; const a = s.state.anomalies.find((k) => k.type === 'absence'); if (!a) return null; a.met = s.memory.now - 100; await T.go(32, 58, Math.PI); const rec = s.provoke('return'); return { rec: !!rec, gone: (s.state.mods[a.cx + ',' + a.cz] ?? []).some((m) => m.t === 'absent') }; });
  r.ok(q?.rec && !q.gone, 'RETURN: what was missing is back');

  // The director on its own.
  q = await ev(async () => { const T = window.T, s = T.s; const d = s.director; const n0 = s.state.anomalies.length; const lv = []; for (let i = 0; i < 1500; i++) { d.tick(1, s.scene(0)); s.state.stats.play += 1; if (i % 300 === 0) lv.push(d.level); } return { lv, session: d.session, made: s.state.anomalies.length - n0 }; });
  r.ok(q.made > 0 && q.made < 26, 'left alone for 25 minutes the director acts, and not often', q);
  r.ok(errors.length === 0, 'no errors in the console', errors.slice(0, 3));
  await browser.close();
  return r.end();
}
