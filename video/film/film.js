/** The film: every frame is a pure function of time, so it renders the same everywhere. */
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { THREE, clamp, lerp, smooth, inOut, out, span, kf, rng, CYAN, Plate, Spider, Eye, Net, web, dust, cloud, glow, strut } from './kit.js';
import timing from '../audio/timing.json';
import dots from './dots.json';

const W = 1920, H = 1080, L = Object.fromEntries(timing.lines.map((l) => [l.id, l])), at = (id, d = 0) => L[id].at + d;
export const LENGTH = timing.length;
const gl = new THREE.WebGLRenderer({ canvas: document.getElementById('gl'), antialias: false, preserveDrawingBuffer: true });
gl.setSize(W, H, false); gl.toneMapping = THREE.NoToneMapping;
const env = new THREE.PMREMGenerator(gl).fromScene(new RoomEnvironment(), 0.03).texture;

// ── Pictures ──
const load = async (url) => { const b = await createImageBitmap(await (await fetch(url)).blob(), { imageOrientation: 'flipY' }); const t = new THREE.Texture(b); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; return t; };
const STILLS = ['page', 'menu', 'walk', 'summary', 'selection', 'explain-simple', 'explain-detailed', 'explain-technical', 'explain-steps', 'explain-example', 'ask', 'cite', 'missed-panel', 'missed', 'memory', 'conflict', 'suggestions', 'research', 'research-full', 'research-sources', 'app-camera', 'app-settings', 'app-providers', 'app-outline', 'app-notes', 'app-chats', 'app-read', 'page-silk', 'page-bark-spider', 'page-vibration', 'page-skylab', 'page-tall', 'popup', 'thailand', 'thailand-bg', 'thailand-spider', 'thailand-key'];
const T = {}, clips = {}, CLIPS = window.CLIPS;
class Clip {
  constructor(name) { this.name = name; this.n = CLIPS[name]; this.i = -1; }
  /** Shows the picture at `s` seconds into the clip; holds the first and last. */
  async show(s) { const i = Math.round(clamp(s * 30, 0, this.n - 1)); if (i !== this.i) { this.i = i; this.tex?.dispose(); this.tex?.image.close?.(); this.tex = await load(`/clips/${this.name}/${String(i + 1).padStart(4, '0')}.jpg`); } return this.tex; }
}

// ── Stage ──
function stage({ glowAt = [0.5, 0.5], tint = [0.05, 0.13, 0.19], motes = 0.6, seed = 3 } = {}) {
  const s = new THREE.Scene(), cam = new THREE.PerspectiveCamera(34, W / H, 0.1, 120); s.environment = env; s.environmentIntensity = 0.55;
  const k = new THREE.DirectionalLight('#dff3ff', 2.4); k.position.set(-4, 6, 8); const b = new THREE.DirectionalLight('#38a8e8', 4); b.position.set(5, -2, -6); s.add(k, b);
  const u = { c: { value: new THREE.Vector2(...glowAt) }, tint: { value: new THREE.Vector3(...tint) } };
  const bg = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: u, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 u; void main(){ u=uv; gl_Position=vec4(position.xy,1.,1.); }', fragmentShader: 'varying vec2 u; uniform vec2 c; uniform vec3 tint; void main(){ float d=length((u-c)*vec2(1.78,1.)); gl_FragColor=vec4(vec3(.0035,.0045,.0065)+tint*exp(-d*d*2.8)*.5,1.); }' }));
  bg.renderOrder = -10; bg.frustumCulled = false; s.add(bg);
  const d = dust(360, 14, seed); d.u.a.value = motes; s.add(d);
  return { s, cam, bg: u, d };
}
const look = (st, [x, y, z, tx = 0, ty = 0, tz = 0]) => { st.cam.position.set(x, y, z); st.cam.lookAt(tx, ty, tz); };
/** x, y, width, height of the panel in a 1280x720 picture. */
const PANEL = [0.6875, 0.02222, 0.3, 0.95556];

// ── Words on screen ──
const words = document.getElementById('words'), dark = []; // when the foot of the picture dims for a headline
/** Text that rises into place and leaves again. */
function type(cls, text, from, to) { const e = document.createElement('div'); e.className = cls; e.innerHTML = text.split('|').map((l) => `<span class="ln">${l.split(' ').map((w) => `<span class="w"><i>${w}</i></span>`).join(' ')}</span>`).join(''); words.append(e); const ws = [...e.querySelectorAll('i')]; return (t) => { const on = t > from - 0.05 && t < to + 0.5; e.style.display = on ? '' : 'none'; if (!on) return; ws.forEach((w, i) => { const a = out(span(t, from + i * 0.055, from + 0.75 + i * 0.055)), z = smooth(span(t, to, to + 0.35)); w.style.transform = `translateY(${(1 - a) * 105}%)`; w.style.opacity = String(1 - z); }); }; }
const texts = [], say = (...a) => { texts.push(type(...a)); if (a[0].includes('foot')) dark.push([a[2] - 0.2, a[3] + 0.5]); };
function chips(cls, list, from, gap, to) { const e = document.createElement('div'); e.className = 'chips ' + cls; e.innerHTML = list.map((x) => `<span>${x}</span>`).join(''); words.append(e); const c = [...e.children]; texts.push((t) => { const on = t > from - 0.05 && t < to + 0.5; e.style.display = on ? (cls === 'all' ? 'grid' : 'flex') : 'none'; if (on) c.forEach((x, i) => { const f = Array.isArray(gap) ? gap[i] : i * gap, a = out(span(t, from + f, from + f + 0.5)); x.style.opacity = String(a * (1 - smooth(span(t, to, to + 0.35)))); x.style.transform = `translateY(${(1 - a) * 18}px)`; }); }); }

const scenes = [];
/** `f(t)` prepares the frame; `to` overlaps the next scene by the length of the transition. */
const scene = (from, to, st, f, cut = 0.55) => scenes.push({ from, to, st, f, cut });

export async function init() {
  await Promise.all(STILLS.map(async (n) => (T[n] = await load(`/stills/${n}`))));
  for (const n of Object.keys(CLIPS)) clips[n] = new Clip(n);
  const bounds = ['name', 'companion', 'read', 'explain', 'ask', 'ai', 'memory', 'camera', 'heat', 'missed', 'scroll', 'research', 'all', 'end'].map((i) => at(i, -0.4));
  const [bName, bComp, bRead, bExpl, bAsk, bAi, bMem, bCam, bHeat, bMiss, bScroll, bRes, bAll, bEnd] = bounds;

  { // 1. Pages drifting by, and slipping away
    const st = stage({ glowAt: [0.5, 0.62], tint: [0.03, 0.08, 0.12] }), r = rng(21), ps = [];
    ['page', 'page-silk', 'page-vibration', 'page-skylab', 'page-bark-spider', 'page', 'page-silk', 'page-vibration', 'page-skylab', 'page-bark-spider', 'page', 'page-silk', 'page-skylab', 'page-vibration'].forEach((n, i) => { const p = new Plate(T[n], 4.8, 2.7, { edge: 0.15 }); const a = i * 2.4, R = 2.7 + r() * 3.2; p.base = [Math.cos(a) * R * 1.25, Math.sin(a) * R * 0.72, 5 - i * 1.75, (r() - 0.5) * 0.5, (r() - 0.5) * 0.9]; p.sp = r(); st.s.add(p); ps.push(p); });
    const sp = new Spider(); sp.scale.setScalar(0.34); st.s.add(sp); const th = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 6), glow(CYAN, 1.8)); st.s.add(th);
    scene(0, bName, st, (t) => {
      look(st, [Math.sin(t * 0.3) * 0.4, 0, 13.5 - t * 0.75, 0, 0, -4]);
      const gone = span(t, at('q2', 0.1), at('q2', 1.9));
      for (const p of ps) { const g = inOut(clamp(gone * 1.6 - p.sp * 0.6)); const [x, y, z, rx, ry] = p.base; p.pose([x, y - g * 5 + Math.sin(t * 0.5 + p.sp * 9) * 0.14, z, rx + g * 1.1, ry + Math.sin(t * 0.3 + p.sp * 5) * 0.08 + g * 0.6]); p.dim = lerp(0.55, 0.05, g) * smooth(span(t, p.sp * 0.7, 1 + p.sp * 0.7)); p.opacity = 1 - g; }
      const k = out(span(t, at('q2', 0.1), at('q2', 2.6))), y = lerp(6.4, 0.7, k) + Math.sin(t * 2.2) * 0.04, z = st.cam.position.z - 8; sp.visible = th.visible = k > 0;
      sp.position.set(0, y, z); sp.rotation.set(-0.25, Math.sin(t * 0.9) * 0.5, Math.PI + Math.sin(t * 1.4) * 0.05); sp.step(0, 0, { time: t, hang: 1 }); strut(th, new THREE.Vector3(0, y + 0.45, z), new THREE.Vector3(0, y + 9, z), 0.008);
    }, 0.25);
    say('big center', 'You read page after page.', at('q1'), at('q2', -0.4)); say('big center low', 'How much of it stays with you?', at('q2'), bName - 0.7);
  }
  { // 2. The name
    const st = stage({ glowAt: [0.5, 0.6], tint: [0.07, 0.2, 0.3] }), sp = new Spider(), w = web(11, 26, 18); w.position.z = -0.05; st.s.add(w, sp);
    scene(bName, bComp, st, (t) => {
      const q = t - bName; look(st, kf(q, [[0, [0.6, -3.4, 3.2, 0, 0.3, 0.5]], [4.2, [-1.5, -9.6, 6.6, 0, -0.75, 0.2]]], (x) => out(x)));
      w.u.t.value = t; w.u.grow.value = lerp(0.35, 1, out(q / 2.6)); w.u.alpha.value = 0.6; sp.position.set(0, 0.5, 0); sp.rotation.set(0, 0, Math.PI + Math.sin(q * 0.5) * 0.16); sp.step(q * 0.55, 0.55 * (1 - smooth(span(q, 1.2, 2.2))), { time: t, raise: smooth(span(q, 1.8, 2.8)) * 0.7 });
    }, 0.6);
    say('word center', 'SPIDAR', bName + 0.12, bComp - 0.35); say('sub center', 'A spider that reads the web with you', at('name', 1.25), bComp - 0.35);
  }
  { // 3. The companion
    const st = stage({ glowAt: [0.7, 0.5] }), p = new Plate(T.page, 9.6, 5.4); st.s.add(p);
    scene(bComp, bRead, st, async (t) => {
      const q = t - bComp, f = q > 3.5; p.tex = await (f ? clips.follow.show((q - 3.5) * 1.35 + 0.3) : clips.menu.show(q - 1.7));
      look(st, [0, 0, 11.5]); p.pose(kf(q, [[0, [3.4, -1.6, -5, -0.35, -0.85, 1]], [1.7, [1.95, 0, 0, 0.04, -0.3, 1]], [2.5, [3.6, 1.35, 2.2, 0.02, -0.16, 1.02]], [3.4, [3.6, 1.35, 2.2, 0.02, -0.14, 1.02]], [4.3, [1.95, 0, 0.2, 0.03, -0.24, 1]], [7.8, [1.75, 0, 0.9, 0.02, -0.12, 1]]]));
    });
    say('head', 'Lives in the|corner of|any page', bComp + 0.5, bRead - 0.3); chips('left', ['Reads with you', 'Follows along', 'Points at what matters', 'Alt + S'], bComp + 1.6, 0.9, bRead - 0.3);
  }
  { // 4. Reading
    const st = stage({ glowAt: [0.3, 0.5] }), p = new Plate(T.walk, 9.6, 5.4), s = new Plate(T.summary, 3.05, 5.23, { crop: PANEL, r: 0.12, edge: 0.7 }); st.s.add(p, s);
    scene(bRead, bExpl, st, async (t) => {
      const q = t - bRead; p.tex = await clips.walk.show(q * 1.5 + 0.8); look(st, [0, 0, 11.5]);
      p.pose(kf(q, [[0, [-1.2, 0.1, 1.6, 0, 0.16, 1.1]], [3.4, [-0.4, 0.1, 2.4, 0, 0.1, 1.1]], [4.5, [-2.3, 0, -0.6, 0, 0.36, 1]], [7, [-2.5, 0, -0.4, 0, 0.3, 1]]])); p.dim = lerp(1, 0.5, smooth(span(q, 3.4, 4.4)));
      const k = out(span(q, 3.4, 4.6)); s.opacity = k; s.pose([lerp(7, 3.2, k), 0, 1.6 + q * 0.05, 0, lerp(-0.9, -0.2, k) + (q - 4) * 0.012, 1]);
    });
    say('head foot', 'Passage by passage', bRead + 0.5, bRead + 3.2); say('head foot', 'In simple words', bRead + 3.9, bExpl - 0.3);
  }
  { // 5. Five ways to explain
    const st = stage({ glowAt: [0.5, 0.35] }), b = new Plate(T.selection, 9.6, 5.4), names = ['simple', 'detailed', 'technical', 'steps', 'example'], cards = names.map((n) => new Plate(T['explain-' + n], 2.75, 4.71, { crop: PANEL, r: 0.12, edge: 0.7 })); st.s.add(b, ...cards);
    const ev = [1.75, 2.45, 3.15, 3.9, 4.95];
    scene(bExpl, bAsk, st, (t) => {
      const q = t - bExpl; look(st, [Math.sin(q * 0.3) * 0.5 - 0.3, 0.1, 11.8, 0, 0, 0]); b.pose(kf(q, [[0, [0, -0.3, 1.8, 0, 0, 1]], [1.4, [0, -0.2, 2.3, 0, 0, 1]], [2.4, [0, 0.4, -3.4, 0, 0, 1]], [7, [0, 0.4, -4, 0, 0, 1]]])); b.dim = lerp(1, 0.3, smooth(span(q, 1.4, 2.3)));
      cards.forEach((c, i) => { const k = out(span(q, ev[i], ev[i] + 0.8)), a = (i - 2) * 0.25; c.opacity = smooth(span(q, ev[i], ev[i] + 0.3)); c.pose([(i - 2) * 2.32, lerp(-4.5, 0.35, k), Math.abs(i - 2) * 0.35 - 0.6 + (1 - k) * 3, (1 - k) * 0.8, -a * 0.6, 0.83]); });
    });
    chips('five', ['Simple', 'Detailed', 'Technical', 'Steps', 'Example'], bExpl, ev.map((e) => e + 0.25), bAsk - 0.3);
  }
  { // 6. Asking
    const st = stage({ glowAt: [0.65, 0.5] }), p = new Plate(T.ask, 9.6, 5.4), a = new Plate(T.ask, 3.35, 5.75, { crop: PANEL, r: 0.12, edge: 0.7 }); st.s.add(p, a);
    scene(bAsk, bAi, st, async (t) => {
      const q = t - bAsk; look(st, [0, 0, 11.5]); const answered = q > 1.75;
      const live = await clips.ask.show(0.35 + q * 1.25); a.tex = answered ? T.ask : live; p.tex = q > 2.1 ? await clips.cite.show(0.2 + (q - 2.1) * 1.8) : live;
      p.pose(kf(q, [[0, [-1.5, 0, -1.6, 0, 0.3, 1]], [2.1, [-1.5, 0, -1.2, 0, 0.28, 1]], [3, [0, 0.1, 1.2, 0, 0.06, 1]], [4.4, [0, 0.1, 1.5, 0, 0, 1]]])); p.dim = kf(q, [[0, [0.45]], [2.1, [0.45]], [2.9, [1]]])[0];
      a.pose(kf(q, [[0, [3.0, 0, 1.5, 0, -0.25, 1]], [2.1, [2.9, 0, 1.9, 0, -0.16, 1]], [3, [3.2, 0, 1.0, 0, -0.1, 0.95]], [4.4, [4.15, 0, 1.2, 0, -0.38, 0.95]]])); a.opacity = 1 - smooth(span(q, 2.1, 2.7));
    });
    say('head foot', 'Ask anything', bAsk + 0.3, bAsk + 1.9); say('head foot', 'See the source', bAsk + 2.3, bAi - 0.3); chips('note', ['Real answer from the free 2B model. Waiting time cut.'], bAsk + 0.4, 0, bAi - 0.3);
  }
  { // 7. Where the AI runs
    const st = stage({ glowAt: [0.32, 0.5], tint: [0.06, 0.18, 0.28] }), [pp, ll] = cloud(110, 2.5, 3, 17), n = new Net(pp, ll, { size: 0.045 }), chip = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 0.2), new THREE.MeshPhysicalMaterial({ color: '#0f1a2c', metalness: 0.7, roughness: 0.25, clearcoat: 1 })), rim = new THREE.LineSegments(new THREE.EdgesGeometry(chip.geometry), glow(CYAN, 2)); chip.add(rim); const g = new THREE.Group(); g.add(n, chip); g.position.set(-3, 0, 0); st.s.add(g);
    const a = new Plate(T['app-settings'], 5.6, 3.02, { crop: [0.265, 0.12, 0.48, 0.46] }), b = new Plate(T['app-providers'], 5.6, 3.02, { crop: [0.27, 0.02, 0.48, 0.46] }); st.s.add(a, b);
    scene(bAi, bMem, st, (t) => {
      const q = t - bAi; look(st, [0, 0, 11.5]); g.rotation.set(0.15, q * 0.22 - 0.5, 0); n.update(t, out(q / 2.2)); chip.rotation.set(Math.sin(t) * 0.1, -q * 0.22 + 0.5, 0);
      const k = inOut(span(q, 2.5, 3.3)), e = out(q / 1); a.pose([lerp(7, 2.7, e), lerp(0.35, 1.75, k), lerp(1, -0.6, k), 0, -0.24, 1]); a.dim = lerp(1, 0.55, k); b.opacity = k; b.pose([2.7, lerp(-4, -1.2, k), 1, 0, -0.24, 1]);
    });
    say('head foot', 'Free, on your computer', bAi + 0.5, bAi + 2.4); say('head foot', 'Or bring your own key', bAi + 2.8, bMem - 0.3);
    chips('row', ['Anthropic', 'OpenAI', 'Google Gemini', 'OpenRouter', 'Ollama', 'LM Studio'], bAi + 2.9, 0.12, bMem - 0.3);
  }
  { // 8. Memory
    const st = stage({ glowAt: [0.5, 0.5], tint: [0.05, 0.16, 0.26] }), [pp, ll] = cloud(170, 7, 3, 29, 0.9); ll[4].push(1); const n = new Net(pp, ll, { size: 0.05 }); st.s.add(n);
    const m = new Plate(T.memory, 9.6, 5.4), c = new Plate(T.conflict, 6.4, 1.35, { crop: [0.2, 0.012, 0.6, 0.225], edge: 0.7 }), src = new Plate(T.suggestions, 3.05, 5.23, { crop: PANEL, r: 0.12, edge: 0.7 }); st.s.add(m, c, src);
    scene(bMem, bCam, st, async (t) => {
      const q = t - bMem; look(st, kf(q, [[0, [2.5, 0.8, 3, 0, 0, -2]], [3, [-0.6, 0.3, 11, 0, 0, 0]], [9, [0.5, 0.2, 11.5, 0, 0, 0]]], smooth)); n.rotation.y = q * 0.07; const back = smooth(span(q, 2.4, 3.4)); n.update(t, out(span(q, -0.4, 2.6)), lerp(1, 0.32, back)); n.position.z = -back * 5;
      m.tex = await clips.memory.show(q - 2.4 + 0.3); m.opacity = back; m.pose(kf(q, [[2.4, [0, -5, 1, -0.7, 0, 1]], [3.5, [0.2, 0.1, 0.6, 0, -0.06, 1]], [5, [0.2, 0.1, 0.9, 0, 0.03, 1]], [5.9, [-1.7, 0, 0.4, 0, 0.24, 1]], [7.1, [-1.7, 0.1, 0.4, 0, 0.22, 1]], [7.8, [-0.5, -0.4, -1.2, 0, 0.05, 1]], [9.2, [-0.5, -0.4, -1.3, 0, 0, 1]]]));
      const k = out(span(q, 5, 6)) * (1 - smooth(span(q, 7, 7.5))); src.opacity = k; src.pose([lerp(6.5, 3.4, k), 0, 1.7, 0, -0.24, 1]); const z = out(span(q, 6.7, 7.4)); c.opacity = z; c.pose([0, lerp(3.4, 0.7, z), 2.8, 0, 0, 1]); m.dim = 1 - 0.55 * z;
    });
    say('head foot', 'What you save becomes memory', bMem + 0.4, bMem + 2.5); say('head foot', 'Linked. Sourced. Searchable.', bMem + 3.4, bMem + 6.8); say('head foot', 'It notices when sources disagree', bMem + 7.2, bCam - 0.3);
  }
  { // 9. The camera
    const st = stage({ glowAt: [0.28, 0.5], tint: [0.05, 0.17, 0.27] }), e = new Eye(), p = new Plate(T['app-camera'], 7.2, 4.05), beam = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 6, 1, true), new THREE.MeshBasicMaterial({ color: CYAN.clone().multiplyScalar(1.6), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false })); st.s.add(e, p, beam);
    scene(bCam, bHeat, st, async (t) => {
      const q = t - bCam, k = inOut(span(q, 1.2, 2.3)), s = Math.max(0, q - 1.9) * 1.55; look(st, [0, 0, lerp(8.4, 11.5, k)]); const run = q > 2; p.tex = run ? await clips.calibrate.show(s) : T['app-camera'];
      const pose = kf(q, [[0, [8.5, 0, 0, 0, -0.9, 1]], [1.2, [8, 0, 0, 0, -0.9, 1]], [2.3, [2.45, 0.1, 0.2, 0, -0.32, 1]], [8, [2.35, 0.1, 0.5, 0, -0.26, 1]]]); p.pose(pose); p.updateMatrixWorld();
      const i = clamp(Math.round(s * 30), 0, dots.length - 1), d = dots[i], ex = lerp(0, -3.1, k), aim = new THREE.Vector3((d[0] - 0.5) * 7.2, (0.5 - d[1]) * 4.05, 0.02).applyMatrix4(p.matrixWorld);
      e.position.set(ex, 0.1, 0); e.scale.setScalar(lerp(2, 1.45, k)); const yaw = run ? clamp(Math.atan2(aim.x - ex, 9) * 1.0, -0.8, 0.8) : Math.sin(q * 1.4) * 0.25, pitch = run ? Math.atan2(aim.y, 6) : 0.05; e.update(t, yaw, pitch);
      const f = run && d[2] ? smooth(span(q, 2.4, 2.8)) : 0; beam.visible = f > 0; beam.material.opacity = 0.28 * f; const o = new THREE.Vector3(ex + Math.sin(yaw) * 1.46, 0.1 + Math.sin(pitch) * 1.46, Math.cos(yaw) * 1.46); strut(beam, o, aim, 0.012);
    });
    say('head foot', 'Follow the dots', bCam + 1.9, bCam + 4.9); say('head foot', 'Nothing is recorded', bCam + 5.3, bHeat - 0.3); chips('note', ['Eye: illustration. Screen: the real training.'], bCam + 2, 0, bHeat - 0.3);
  }
  { // 10. The heatmap: the reader's own page, taken apart in depth
    const st = stage({ glowAt: [0.5, 0.5], tint: [0.05, 0.1, 0.12] }), k = 11.6 / 2000, wx = 11.6, hy = 1005 * k, p = new Plate(T['thailand-bg'], wx, hy, { r: 0.18 });
    const cut = (tex, [x, y, w, h], o) => { const c = new Plate(tex, w * k, h * k, o); c.off = [(x + w / 2 - 1000) * k, (502.5 - y - h / 2) * k]; st.s.add(c); return c; }; st.s.add(p);
    const s = cut(T['thailand-spider'], [0, 780, 220, 225], { edge: 0, r: 0, shadow: false }), key = cut(T['thailand-key'], [218, 943, 616, 52], { edge: 0.3, r: 0.07 });
    scene(bHeat, bMiss, st, (t) => {
      const q = t - bHeat; look(st, kf(q, [[0, [-3.4, -2.6, 5.4, -1.8, -0.9, 0]], [1.5, [-1.4, -1.3, 9, -0.7, -0.75, 0]], [4.6, [1.0, 0.1, 12.6, 0, -0.62, 0]]], smooth)); p.u.gray.value = 1; p.u.hot.value.set(0.345, 0.255, 0, 0); p.u.reveal.value = out(span(q, 0.25, 2.2)); p.dim = 0.94;
      s.position.set(s.off[0], s.off[1], 0.55); key.position.set(key.off[0], key.off[1], 0.4);
    });
    say('head foot shade', 'Where your eyes rested', bHeat + 0.6, bMiss - 0.3); chips('note', ['A webcam estimate: good to a section, not to a word.'], bHeat + 1.2, 0, bMiss - 0.3);
  }
  { // 11. What did I miss?
    const st = stage({ glowAt: [0.6, 0.5], tint: [0.12, 0.07, 0.06] }), p = new Plate(T['missed-panel'], 9.6, 5.4), a = new Plate(T['missed-panel'], 3.2, 5.49, { crop: PANEL, r: 0.12, edge: 0.6 }); st.s.add(p, a);
    scene(bMiss, bScroll, st, async (t) => {
      const q = t - bMiss, go = q > 2.6; look(st, [0, 0, 11.5]); p.tex = go ? await clips.missed.show((q - 2.6) * 1.9) : T['missed-panel']; const k = smooth(span(q, 2.5, 3.2));
      p.pose(kf(q, [[0, [-1.6, 0, -1, 0, 0.3, 1]], [2.5, [-1.6, 0, -0.6, 0, 0.26, 1]], [3.4, [-0.1, 0, 1.4, 0, 0.05, 1.02]], [6.2, [0.1, 0, 1.7, 0, 0, 1.02]]])); p.dim = lerp(0.6, 1, k); const e = out(q / 0.9); a.opacity = e * (1 - k); a.pose([lerp(6.5, 3.1, e) + k * 1.5, 0, 1.8, 0, -0.22, 1]);
    });
    say('head foot shade', 'What did I miss?', bMiss + 0.3, bMiss + 2.6); say('head foot shade', 'It walks you back', bMiss + 3.2, bScroll - 0.3); chips('note', ['Needs no camera and no AI'], bMiss + 0.8, 0, bScroll - 0.3);
  }
  { // 12. Scrolling with the eyes
    const st = stage({ glowAt: [0.65, 0.5] }), im = T['page-tall'].image, share = (im.width * 0.5625) / im.height, p = new Plate(T['page-tall'], 9.6, 5.4, { crop: [0, 0, 1, share] }), ring = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.425, 64), glow(CYAN, 1.2)), halo = new THREE.Mesh(new THREE.CircleGeometry(0.4, 48), new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0.16, depthWrite: false })); ring.add(halo); p.add(ring); st.s.add(p);
    scene(bScroll, bRes, st, (t) => {
      const q = t - bScroll; look(st, [0, 0, 11.5]); p.pose(kf(q, [[0, [2.2, 0, -0.6, 0.06, -0.4, 1]], [5.4, [1.9, 0, 0.6, 0.02, -0.2, 1]]], (x) => x));
      const s = smooth(span(q, 2.1, 5)) * 0.24 * (1 - share); p.crop([0, s, 1, share]);
      const row = Math.min(q * 1.6, 3.4), x = ((row % 1) - 0.5) * 4.4 - 0.2, y = 1.6 - Math.min(3, Math.floor(row)) * 0.95 - Math.max(0, 0); ring.position.set(q > 2.1 ? -0.4 + Math.sin(q * 2.6) * 1.6 : x, q > 2.1 ? -1.45 + Math.sin(q * 5) * 0.05 : y, 0.06);
    });
    say('head', 'Eyes low?|The page|scrolls', bScroll + 0.4, bRes - 0.3); chips('note', ['Illustration of “Scroll as I read”'], bScroll + 0.6, 0, bRes - 0.3);
  }
  { // 13. Research
    const st = stage({ glowAt: [0.5, 0.5], tint: [0.05, 0.17, 0.27] }), w = web(8, 20, 12, 9); w.position.z = -2.2; st.s.add(w);
    const spots = [[-4.1, 1.75, 0], [4.1, 1.75, -0.4], [-4.3, -1.65, -0.3], [4.2, -1.6, 0.2], [0, -2.35, 0.3]], names = ['page', 'page-silk', 'page-bark-spider', 'page-vibration', 'page-skylab'], ps = names.map((n) => new Plate(T[n], 2.9, 1.63, { r: 0.09 })), line = spots.map(() => new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 6), glow(CYAN, 1.8))), q0 = new Plate(T.research, 4.6, 0.52, { crop: [0.366, 0.165, 0.42, 0.085], edge: 0.9, r: 0.1 }), run = new Plate(T.research, 9.6, 5.4), rep = new Plate(T['research-full'], 6.6, 4.1, { edge: 0.6 }); st.s.add(...ps, ...line, run, rep);
    const sp = new Spider(); sp.scale.setScalar(0.36); st.s.add(sp); const im = T['research-full'].image, cropH = (y, h) => [0.355, y, 0.625, h], hh = (0.625 * im.width * (4.1 / 6.6)) / im.height;
    scene(bRes, bAll, st, async (t) => {
      const q = t - bRes; look(st, [Math.sin(q * 0.4) * 0.5, 0.1, lerp(9.6, 11.5, out(q / 3))]); w.u.t.value = t; w.u.grow.value = out(q / 3.4); w.u.alpha.value = 0.4;
      const k = inOut(span(q, 4.3, 5.3)), o = new THREE.Vector3(0, 0.1, 0); spots.forEach((s, i) => { const a = out(span(q, 1.5 + i * 0.42, 2.2 + i * 0.42)), e = new THREE.Vector3(...s); line[i].visible = a > 0 && k < 1; strut(line[i], o, o.clone().lerp(e, a), 0.014 * (1 - k)); ps[i].opacity = smooth(span(q, 1.75 + i * 0.42, 2.2 + i * 0.42)) * (1 - k); ps[i].pose([s[0], s[1], s[2] - k * 3, 0, -s[0] * 0.06, 0.7 + 0.3 * a]); });
      sp.visible = k < 0.98; sp.scale.setScalar(0.4 * (1 - k)); sp.rotation.z = Math.PI + q * 0.35; sp.step(q * 0.9, 0.8, { time: t });
      run.visible = false; run.opacity = 0; const a = inOut(span(q, 4.4, 5.4)); rep.opacity = a; rep.crop(cropH(lerp(0.085, 0.775 - hh * 0.42, smooth(span(q, 5.6, 7.7))), hh)); rep.pose([0.4, lerp(-5, 0.62, a), 0.8, lerp(-0.7, 0, a), lerp(0, -0.12, a), 1.05]);
    });
    say('head foot', 'It follows the links', bRes + 1.3, bRes + 4.2); say('head foot shade', 'Compares the sources', bRes + 4.9, bAll - 0.3); chips('note', ['Respects robots.txt, logins and paywalls'], bRes + 1.6, 0, bAll - 0.3);
  }
  { // 14. Everything
    const st = stage({ glowAt: [0.5, 0.5], tint: [0.05, 0.15, 0.23] }), all = ['walk', 'summary', 'explain-steps', 'ask', 'missed', 'suggestions', 'thailand', 'memory', 'research', 'research-sources', 'app-outline', 'app-notes', 'app-chats', 'app-camera', 'app-settings', 'app-read', 'conflict', 'selection', 'explain-example', 'app-providers', 'menu'], cols = 7, ps = all.map((n, i) => { const p = new Plate(T[n], 3.5, 1.97, { r: 0.1, shadow: false }), c = (i % cols) - 3, r = 1 - Math.floor(i / cols), a = c * 0.25; p.pose([Math.sin(a) * 14.5, r * 2.2, 14.5 - Math.cos(a) * 14.5 - 0, 0, -a, 1]); st.s.add(p); return p; });
    scene(bAll, bEnd, st, (t) => {
      const q = t - bAll; look(st, kf(q, [[0, [-3.6, 0.6, 5.2, -3.9, 0.3, 0]], [3.6, [3.2, -0.3, 7.2, 3.2, -0.2, 0]], [5.4, [0, 0, 14.5, 0, 0, 0]], [9.5, [0, 0, 16, 0, 0, 0]]], smooth)); const f = smooth(span(q, 4.2, 5.4)); ps.forEach((p, i) => { p.opacity = out(span(q, -0.3 + (i % 7) * 0.05, 0.5 + (i % 7) * 0.05)); p.dim = lerp(0.95, 0.13, f); });
    });
    chips('all', ['Page summary', 'Read what’s visible', 'Explain, 5 levels', 'Ask with sources', 'Follow along', 'Suggestions', 'What did I miss?', 'Guided review', 'Camera Mode', 'Eye training', 'Heatmap', 'Reading path', 'Scroll as I read', 'Past sessions', 'Memory map', 'Search by meaning', 'Conflict alerts', 'Export and import', 'Research reports', 'Change checks', 'Outlines', 'Notes', 'Conversations', 'Free local AI', 'Your own AI key', 'Token limits', 'Pause on any site'], bAll + 4.5, 0.055, bEnd - 0.35);
  }
  { // 15. Goodnight
    const st = stage({ glowAt: [0.5, 0.62], tint: [0.07, 0.2, 0.3] }), sp = new Spider(), w = web(11, 26, 18); w.position.z = -0.05; st.s.add(w, sp);
    scene(bEnd, LENGTH + 1, st, (t) => { const q = t - bEnd; look(st, kf(q, [[0, [0, -6, 5, 0, 0.4, 0.3]], [6, [0, -9.8, 9.6, 0, -0.95, 0]]], (x) => out(x))); w.u.t.value = t; w.u.grow.value = 1; w.u.alpha.value = 0.55; sp.position.set(0, 1.05, 0); sp.rotation.z = Math.PI + Math.sin(q * 0.4) * 0.1; sp.step(0, 0, { time: t, raise: smooth(span(q, 1.4, 2.2)) * (0.6 + 0.4 * Math.sin(q * 3)) }); });
    say('word center', 'SPIDAR', bEnd + 0.15, LENGTH + 2); say('sub center', 'Read more. Miss less.', at('end', 0.8), LENGTH + 2); say('tiny center', 'Click the spider to begin', at('end', 2.3), LENGTH + 2);
  }
}

// ── Grading: depth of light, transitions, grain ──
const rt = (w, h, s = 0) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: s });
const A = rt(W, H, 4), B = rt(W, H, 4), S1 = rt(480, 270), S2 = rt(480, 270), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), qs = new THREE.Scene(), qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); quad.frustumCulled = false; qs.add(quad);
const pass = (frag, uniforms) => new THREE.ShaderMaterial({ uniforms, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 u; void main(){ u=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: 'varying vec2 u; ' + frag });
const MIX = `uniform sampler2D a, b; uniform float k; vec3 scene(vec2 u){ if(k<=0.) return texture2D(a,u).rgb; float e=k*k*(3.-2.*k); vec3 x=vec3(0.), y=vec3(0.); for(int i=0;i<18;i++){ float s=(float(i)+fract(sin(dot(u,vec2(12.9,78.2)))*43758.5)-.5)/17.; x+=texture2D(a,.5+(u-.5)*(1.-e*(.16+s*.16))).rgb; y+=texture2D(b,.5+(u-.5)*(1.+(1.-e)*(.10+s*.14))).rgb; } return mix(x,y,smoothstep(.25,.75,k))/18.; }`;
const bright = pass(MIX + 'void main(){ vec3 c=vec3(0.); for(int i=0;i<4;i++) c+=max(scene(u+(vec2(mod(float(i),2.),floor(float(i)/2.))-.5)/vec2(960.,540.))-1.02,0.); gl_FragColor=vec4(min(c*.25,4.),1.); }', { a: { value: null }, b: { value: null }, k: { value: 0 } });
const blur = pass('uniform sampler2D m; uniform vec2 d; void main(){ vec3 c=vec3(0.); float w=0.; for(int i=-12;i<=12;i++){ float x=float(i), g=exp(-x*x/46.)+.12*exp(-abs(x)/7.); c+=texture2D(m,u+d*x).rgb*g; w+=g; } gl_FragColor=vec4(c/w,1.); }', { m: { value: null }, d: { value: new THREE.Vector2() } });
const final = pass(MIX + `uniform sampler2D g; uniform float t, fade, foot; float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
vec3 srgb(vec3 c){ return mix(12.92*c, 1.055*pow(max(c,vec3(1e-6)),vec3(1./2.4))-.055, step(.0031308,c)); }
void main(){ vec3 c=scene(u)+texture2D(g,u).rgb*1.5; vec3 hi=max(c-1.,0.); c=min(c,1.)+0.*hi; float v=length((u-.5)*vec2(1.,.86)); c*=1.-.42*smoothstep(.38,.78,v); c*=mix(1.,.035,foot*smoothstep(.36,.06,u.y)); c=srgb(c*fade); c+=(h(u*vec2(1920.,1080.))-.5)*.007; gl_FragColor=vec4(c,1.); }`, { a: { value: null }, b: { value: null }, k: { value: 0 }, g: { value: null }, t: { value: 0 }, fade: { value: 1 }, foot: { value: 0 } });
const draw = (m, target) => { quad.material = m; gl.setRenderTarget(target); gl.render(qs, qc); };

export async function seek(t) {
  let i = scenes.findIndex((s) => t < s.to); if (i < 0) i = scenes.length - 1; const s = scenes[i], n = scenes[i + 1], k = n ? span(t, s.to - s.cut / 2, s.to + s.cut / 2) : 0, p = scenes[i - 1], kp = p ? span(t, p.to - p.cut / 2, p.to + p.cut / 2) : 1;
  const [x, y, m] = kp < 1 ? [p, s, kp] : k > 0 ? [s, n, k] : [s, null, 0];
  const go = async (sc, target) => { sc.st.d.u.t.value = t; await sc.f(t); gl.setRenderTarget(target); gl.render(sc.st.s, sc.st.cam); };
  await go(x, A); if (y) await go(y, B);
  for (const q of [bright, final]) { q.uniforms.a.value = A.texture; q.uniforms.b.value = B.texture; q.uniforms.k.value = m; }
  draw(bright, S1); blur.uniforms.m.value = S1.texture; blur.uniforms.d.value.set(1.6 / 480, 0); draw(blur, S2); blur.uniforms.m.value = S2.texture; blur.uniforms.d.value.set(0, 1.6 / 270); draw(blur, S1);
  final.uniforms.g.value = S1.texture; final.uniforms.t.value = t; final.uniforms.foot.value = Math.max(0, ...dark.map(([a, b]) => smooth(span(t, a, a + 0.5)) * (1 - smooth(span(t, b - 0.4, b + 0.3))))); final.uniforms.fade.value = smooth(t / 0.9) * (1 - smooth(span(t, LENGTH - 1, LENGTH - 0.05))); draw(final, null); gl.getContext().finish();
  texts.forEach((f) => f(t)); words.style.opacity = String(1 - smooth(span(t, LENGTH - 1, LENGTH - 0.1)));
}
window.film = { init, seek, LENGTH };
