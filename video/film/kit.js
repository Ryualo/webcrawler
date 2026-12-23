/** Building blocks: easing, UI plates, the 3D spider, eye, web and network. */
import * as THREE from 'three';
export { THREE };
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
export const inOut = (x) => { x = clamp(x); return x < 0.5 ? 8 * x ** 4 : 1 - (-2 * x + 2) ** 4 / 2; };
export const out = (x) => 1 - (1 - clamp(x)) ** 4;
export const span = (t, a, b) => clamp((t - a) / (b - a));
/** Keyframes [[time, [values]], ...], eased between neighbours. */
export const kf = (t, k, e = inOut) => { let i = k.findIndex((x) => x[0] > t); if (i < 0) return k[k.length - 1][1]; if (!i) return k[0][1]; const [a, u] = k[i - 1], [b, v] = k[i]; return u.map((x, n) => lerp(x, v[n], e((t - a) / (b - a)))); };
export const rng = (s) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
export const CYAN = new THREE.Color('#6cc7f0'), RED = new THREE.Color('#f07a6c'), INK = new THREE.Color('#0c1322');

const plateVert = 'varying vec2 u; void main(){ u=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }';
const plateFrag = `varying vec2 u; uniform sampler2D map; uniform vec4 crop, focus, hot; uniform vec2 size; uniform float r, opacity, dim, gray, reveal, focusOn, edge, feather, has;
float box(vec2 p, vec2 b, float r){ vec2 q=abs(p)-b+r; return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
void main(){ vec2 p=(u-.5)*size; float d=box(p,size*.5,r), aa=fwidth(d); float a=1.-smoothstep(-aa,aa,d);
 if(feather>0.) a*=smoothstep(0.,-feather,d);
 vec2 t=vec2(crop.x+u.x*crop.z, 1.-crop.y-(1.-u.y)*crop.w); vec4 c=texture2D(map,t); vec3 k=c.rgb*has;
 float l=dot(k,vec3(.2126,.7152,.0722)); float rv=smoothstep(reveal*1.7+.02, reveal*1.7-.28, length((t-hot.xy)*vec2(size.x/size.y*crop.z/crop.z,1.))); k=mix(k, vec3(l)*vec3(.62,.68,.74), gray*(1.-rv));
 vec2 q=abs(vec2(t.x,1.-t.y)-focus.xy-focus.zw*.5)-focus.zw*.5; float o=smoothstep(0.,.05,max(q.x,q.y)); k*=1.-focusOn*o*.62;
 k*=dim; k+=edge*vec3(.15,.55,.85)*smoothstep(-.035,0.,d);
 gl_FragColor=vec4(k,a*c.a*opacity); }`;
const shadowFrag = `varying vec2 u; uniform vec2 size; uniform float opacity, pad; void main(){ vec2 p=(u-.5)*(size+2.*pad); vec2 q=abs(p)-size*.5+.3; float d=length(max(q,0.)); gl_FragColor=vec4(0.,.004,.01,opacity*.7*pow(1.-clamp(d/pad,0.,1.),2.2)); }`;

/** A piece of real interface, floating. `crop` is x, y, width, height of the picture from its top left, 0..1. */
export class Plate extends THREE.Group {
  constructor(tex, w, h, { crop = [0, 0, 1, 1], r = 0.16, edge = 0.5, shadow = true, feather = 0 } = {}) {
    super();
    this.u = { map: { value: tex }, crop: { value: new THREE.Vector4(...crop) }, focus: { value: new THREE.Vector4(0, 0, 1, 1) }, hot: { value: new THREE.Vector4() }, size: { value: new THREE.Vector2(w, h) }, r: { value: r }, opacity: { value: 1 }, dim: { value: 1 }, gray: { value: 0 }, reveal: { value: 0 }, focusOn: { value: 0 }, edge: { value: edge }, feather: { value: feather }, has: { value: 1 } };
    this.face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.ShaderMaterial({ vertexShader: plateVert, fragmentShader: plateFrag, uniforms: this.u, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
    if (shadow) {
      const pad = 1.5; this.su = { size: this.u.size, opacity: { value: 1 }, pad: { value: pad } };
      const s = new THREE.Mesh(new THREE.PlaneGeometry(w + pad * 2, h + pad * 2).translate(0, -0.35, 0), new THREE.ShaderMaterial({ vertexShader: plateVert, fragmentShader: shadowFrag, uniforms: this.su, transparent: true, depthWrite: false }));
      s.position.set(0, 0, -0.12); s.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.hypot(w, h) / 2 + pad * 2); /* sorted as straight behind, so it is always drawn before the face */ this.add(s);
    }
    this.add(this.face);
  }
  set opacity(v) { this.u.opacity.value = v; if (this.su) this.su.opacity.value = v; this.visible = v > 0.003; }
  set dim(v) { this.u.dim.value = v; }
  set tex(t) { if (t) this.u.map.value = t; }
  crop(a) { this.u.crop.value.set(...a); return this; }
  focus(rect, on) { this.u.focus.value.set(...rect); this.u.focusOn.value = on; }
  /** x, y, z, turn about x, turn about y, scale */
  pose([x, y, z, rx = 0, ry = 0, s = 1]) { this.position.set(x, y, z); this.rotation.set(rx, ry, 0); this.scale.setScalar(s); return this; }
}

export const glow = (color, k = 2, opacity = 1) => new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(k), transparent: opacity < 1, opacity });
const up = new THREE.Vector3(0, 1, 0), tmp = new THREE.Vector3();
/** Lays a unit cylinder between two points. */
export function strut(m, a, b, r = 1) { tmp.subVectors(b, a); const l = tmp.length() || 1e-4; m.position.copy(a).addScaledVector(tmp, 0.5); m.scale.set(r, l, r); m.quaternion.setFromUnitVectors(up, tmp.divideScalar(l)); }
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** SPIDAR's spider, in three dimensions: the same faceted body, legs and stance as on the page. */
export class Spider extends THREE.Group {
  constructor() {
    super();
    const shell = new THREE.MeshPhysicalMaterial({ color: '#122036', metalness: 0.55, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.18, flatShading: true }), limb = new THREE.MeshPhysicalMaterial({ color: '#0f1a2c', metalness: 0.5, roughness: 0.3, clearcoat: 0.8 });
    const line = glow(CYAN, 1.5);
    const gem = (rings, n) => { // facets between rings of [y, radius x, radius z, height]
      const p = []; const at = ([y, rx, rz, h], i) => { const a = (i / n) * Math.PI * 2; return [Math.sin(a) * rx, y, h + Math.cos(a) * rz]; };
      const pos = [], edges = [];
      for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < n; i++) { const a = at(rings[k], i), b = at(rings[k], i + 1), c = at(rings[k + 1], i), d = at(rings[k + 1], i + 1); pos.push(...a, ...c, ...b, ...b, ...c, ...d); edges.push([c, d], [a, c]); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
      const grp = new THREE.Group(); const m = new THREE.Mesh(g, shell); m.material.side = THREE.DoubleSide; grp.add(m);
      for (const [a, b] of edges) { if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.02) continue; const s = new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.0075, 1, 5), line); strut(s, V(...a), V(...b)); grp.add(s); }
      return grp;
    };
    this.abdomen = gem([[-1.62, 0.01, 0.01, 0.42], [-1.28, 0.36, 0.3, 0.42], [-0.72, 0.5, 0.44, 0.4], [-0.3, 0.32, 0.3, 0.28], [-0.1, 0.08, 0.08, 0.2]], 6);
    this.head = gem([[-0.16, 0.2, 0.14, 0.18], [0.1, 0.4, 0.27, 0.2], [0.44, 0.34, 0.24, 0.2], [0.68, 0.14, 0.1, 0.16], [0.72, 0.01, 0.01, 0.16]], 6);
    this.core = new THREE.Mesh(new THREE.OctahedronGeometry(0.2), glow(CYAN, 2.6)); this.core.scale.set(0.8, 1.7, 0.5); this.core.position.set(0, -0.92, 0.84); this.abdomen.add(this.core);
    this.eyes = [[-0.1, 0.62, 0.32, 0.06], [0.1, 0.62, 0.32, 0.06], [-0.23, 0.5, 0.36, 0.042], [0.23, 0.5, 0.36, 0.042]].map(([x, y, z, r]) => { const e = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), glow(new THREE.Color('#d8f3ff'), 2.2)); e.position.set(x, y, z); this.head.add(e); return e; });
    this.add(this.abdomen, this.head);
    this.legs = [-1, 1].flatMap((s) => [[8, 13, 52, 98], [11, 7, 98, 48], [11, 0, 96, -30], [8, -6, 58, -96]].map(([hx, hy, rx, ry], pair) => {
      const seg = [0.062, 0.048, 0.03].map((r, i) => { const g = new THREE.Group(), tube = new THREE.Mesh(new THREE.CylinderGeometry(r * (i === 2 ? 0.35 : 0.8), r, 1, 8), limb), core = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.28, r * 0.28, 1, 5), line); core.position.set(0, 0, r * 0.92); g.add(tube, core); this.add(g); return g; });
      const joints = [0.075, 0.055].map((r) => { const j = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), line); this.add(j); return j; });
      return { hip: V((s * hx) / 32, hy / 32, 0.2), rest: V((s * rx) / 32, ry / 32, 0), seg, joints, off: (((pair + (s > 0 ? 1 : 0)) % 2) * 0.5 + (3 - pair) * 0.05) % 1, s, pair };
    }));
    this.step(0, 0);
  }
  /** `phase` counts strides, `walk` 0..1 how much it is walking, `hang` pulls the feet in as on a thread. */
  step(phase, walk, { time = 0, hang = 0, raise = 0 } = {}) {
    const breathe = Math.sin(time * 1.9) * 0.02;
    this.head.position.z = breathe; this.abdomen.position.z = breathe * 1.5 + Math.sin(phase * Math.PI * 4) * 0.02 * walk; this.abdomen.rotation.z = Math.sin(phase * Math.PI * 2) * 0.05 * walk;
    this.core.material.color.copy(CYAN).multiplyScalar(2.3 + Math.sin(time * 2.4) * 0.7);
    for (const l of this.legs) {
      const c = (phase + l.off) % 1, sw = 0.38, k = c < sw ? smooth(c / sw) : 1 - (c - sw) / (1 - sw), lift = c < sw ? Math.sin((c / sw) * Math.PI) : 0;
      const f = l.rest.clone(); f.y += (k - 0.5) * 0.9 * walk; f.z += lift * 0.5 * walk;
      if (raise && l.pair === 0) { f.z += raise * (0.75 + 0.25 * Math.sin(time * 3.1 + l.s)); f.y += raise * 0.25; }
      if (hang) { const curl = 0.62 + 0.05 * Math.sin(time * 1.6 + l.pair + l.s); f.lerp(V(l.rest.x * curl, l.rest.y * 0.8 + 0.2, 0.55 + 0.12 * Math.sin(time * 1.3 + l.pair * 2)), hang); }
      const a = l.hip, d = f.clone().sub(a), side = V(-d.y, d.x, 0).normalize().multiplyScalar((Math.sign(-l.rest.y * l.s) || 1) * 0.3), high = 0.95 + lift * 0.2;
      const knee = a.clone().addScaledVector(d, 0.36).add(side); knee.z += high; const ankle = a.clone().addScaledVector(d, 0.76).addScaledVector(side, 0.7); ankle.z += high * 0.55;
      strut(l.seg[0], a, knee); strut(l.seg[1], knee, ankle); strut(l.seg[2], ankle, f); l.joints[0].position.copy(knee); l.joints[1].position.copy(ankle);
    }
  }
}

/** An orb web: spokes and a spiral that can grow. */
export function web(R = 9, spokes = 22, turns = 15, seed = 5) {
  const r = rng(seed), an = Array.from({ length: spokes }, (_, i) => ((i + (r() - 0.5) * 0.5) / spokes) * Math.PI * 2), pts = [], ord = [];
  const seg = (a, b, k0, k1) => { pts.push(...a, ...b); ord.push(k0, k1); }, P = (i, d) => { const a = an[((i % spokes) + spokes) % spokes]; return [Math.cos(a) * d, Math.sin(a) * d, 0]; };
  for (let i = 0; i < spokes; i++) seg([0, 0, 0], P(i, R), 0, 0.3);
  const n = spokes * turns; for (let i = 0; i < n; i++) { const d0 = 0.7 + ((R - 1) * i) / n, d1 = 0.7 + ((R - 1) * (i + 1)) / n, m = P(i, d0), q = P(i + 1, d1), mid = [(m[0] + q[0]) * 0.485, (m[1] + q[1]) * 0.485, 0]; seg(m, mid, 0.25 + (0.75 * i) / n, 0.25 + (0.75 * (i + 0.5)) / n); seg(mid, q, 0.25 + (0.75 * (i + 0.5)) / n, 0.25 + (0.75 * (i + 1)) / n); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); g.setAttribute('o', new THREE.Float32BufferAttribute(ord, 1));
  const u = { grow: { value: 1 }, alpha: { value: 0.5 }, t: { value: 0 } };
  const m = new THREE.LineSegments(g, new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: 'attribute float o; varying float k; varying vec3 p; void main(){ k=o; p=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'varying float k; varying vec3 p; uniform float grow, alpha, t; void main(){ if(k>grow) discard; float tip=smoothstep(.04,0.,grow-k)*step(grow,.999); float pulse=pow(max(0.,sin(length(p)*1.3-t*3.)),18.); gl_FragColor=vec4(vec3(.34,.72,.95)*(1.+tip*5.+pulse*1.6), alpha*smoothstep(9.5,3.,length(p))+tip*.8); }' }));
  m.u = u; return m;
}

export function dust(n = 420, R = 16, seed = 3) {
  const r = rng(seed), g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, () => (r() - 0.5) * 2 * R), 3)); g.setAttribute('s', new THREE.Float32BufferAttribute(Array.from({ length: n }, r), 1));
  const u = { t: { value: 0 }, a: { value: 0.6 } };
  const m = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: 'attribute float s; uniform float t; varying float k; void main(){ vec3 p=position+vec3(sin(t*.2+s*40.),sin(t*.16+s*70.)+t*.06,cos(t*.13+s*20.))*.5; vec4 v=modelViewMatrix*vec4(p,1.); k=.25+.75*fract(s*7.); gl_PointSize=(14.+30.*fract(s*13.))/max(1.,-v.z); gl_Position=projectionMatrix*v; }', fragmentShader: 'varying float k; uniform float a; void main(){ float d=length(gl_PointCoord-.5); gl_FragColor=vec4(.45,.75,.95, a*k*smoothstep(.5,0.,d)); }' }));
  m.u = u; m.frustumCulled = false; return m;
}

/** Glowing points joined to their neighbours, with signals running along the links. */
export class Net extends THREE.Group {
  constructor(pos, links, { size = 0.09, colour = CYAN } = {}) {
    super(); this.pos = pos.map((p) => V(...p)); this.links = links;
    this.nodes = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshBasicMaterial({ transparent: true }), pos.length); this.size = size; this.colour = colour;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(links.flatMap(([a, b]) => [...pos[a], ...pos[b]]), 3)); g.setAttribute('k', new THREE.Float32BufferAttribute(links.flatMap(() => [0, 1]), 1)); g.setAttribute('id', new THREE.Float32BufferAttribute(links.flatMap((_, i) => [i / links.length, i / links.length]), 1)); g.setAttribute('bad', new THREE.Float32BufferAttribute(links.flatMap((l) => [l[2] ? 1 : 0, l[2] ? 1 : 0]), 1));
    this.u = { t: { value: 0 }, grow: { value: 1 }, a: { value: 1 }, bad: { value: 0 } };
    this.lines = new THREE.LineSegments(g, new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: 'attribute float k, id, bad; varying float q, i, b; void main(){ q=k; i=id; b=bad; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'varying float q, i, b; uniform float t, grow, a, bad; void main(){ float g=clamp(grow*1.5-i*.5,0.,1.); if(q>g) discard; float s=pow(max(0.,1.-abs(fract(t*.45+i*7.)-q)*9.),2.); vec3 c=mix(vec3(.2,.5,.75), vec3(1.6,.35,.25), b*bad); gl_FragColor=vec4(c*(.75+s*4.), a*(.34+s*.6+b*bad*.6)); }' }));
    this.nodes.frustumCulled = this.lines.frustumCulled = false; this.add(this.lines, this.nodes); this.m = new THREE.Matrix4(); this.c = new THREE.Color();
  }
  update(t, grow = 1, alpha = 1, bad = 0) {
    this.u.t.value = t; this.u.grow.value = grow; this.u.a.value = alpha; this.u.bad.value = bad; this.nodes.material.opacity = alpha;
    const hot = new Set(this.links.filter((l) => l[2]).flatMap((l) => [l[0], l[1]]));
    this.pos.forEach((p, i) => { const k = out(clamp(grow * 1.8 - (i / this.pos.length) * 0.8)), s = this.size * k * (1 + 0.18 * Math.sin(t * 2 + i)) * (hot.has(i) ? 1 + bad * 0.6 : 1); this.m.makeScale(s, s, s).setPosition(p); this.nodes.setMatrixAt(i, this.m); this.c.copy(this.colour).lerp(RED, hot.has(i) ? bad : 0).multiplyScalar(1.35); this.nodes.setColorAt(i, this.c); });
    this.nodes.instanceMatrix.needsUpdate = true; if (this.nodes.instanceColor) this.nodes.instanceColor.needsUpdate = true;
  }
}
export function cloud(n, R, near, seed = 11, flat = 1) {
  const r = rng(seed), p = []; while (p.length < n) { const v = [(r() - 0.5) * 2, (r() - 0.5) * 2, (r() - 0.5) * 2]; if (Math.hypot(...v) < 1) p.push([v[0] * R, v[1] * R * 0.72, v[2] * R * flat]); }
  const l = []; for (let i = 0; i < n; i++) p.map((q, j) => [Math.hypot(q[0] - p[i][0], q[1] - p[i][1], q[2] - p[i][2]), j]).filter(([, j]) => j !== i).sort((a, b) => a[0] - b[0]).slice(0, near).forEach(([, j]) => { if (!l.some((x) => (x[0] === j && x[1] === i) || (x[0] === i && x[1] === j))) l.push([i, j]); });
  return [p, l];
}

/** An illustrated eye. */
export class Eye extends THREE.Group {
  constructor() {
    super();
    this.u = { t: { value: 0 }, pupil: { value: 0.3 } }; this.ball = new THREE.Group();
    this.ball.add(new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: 'varying vec3 p, n; void main(){ p=position; n=normalize(normalMatrix*normal); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: `varying vec3 p, n; uniform float t, pupil;
float h(vec2 x){ return fract(sin(dot(x,vec2(41.3,289.1)))*43758.5); } float ns(vec2 x){ vec2 i=floor(x), f=fract(x); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y); }
void main(){ float a=acos(clamp(p.z,-1.,1.)), th=atan(p.y,p.x), q=a/.56; float lit=.18+.82*pow(max(0.,dot(n,normalize(vec3(-.45,.55,.8)))),1.2);
 vec3 w=mix(vec3(.50,.58,.66),vec3(.30,.38,.47),smoothstep(.6,1.6,a)); float vein=smoothstep(.80,.95,ns(vec2(th*9.+ns(vec2(a*8.,th*3.))*2.,a*5.))); w=mix(w,vec3(.4,.3,.36),vein*.25*smoothstep(.7,1.2,a));
 float f=ns(vec2(th*34.,q*2.6))*.6+ns(vec2(th*90.,q*5.))*.4; vec3 iris=mix(vec3(.02,.12,.22),vec3(.22,.68,.98),f*smoothstep(1.,.35,q)+.12); iris+=vec3(.5,.85,1.)*pow(max(0.,1.-abs(q-pupil-.07)*9.),2.)*.55; iris*=smoothstep(1.02,.84,q)*.9+.1;
 float ring=smoothstep(.02,0.,abs(q-.72-.02*sin(t*2.)))*step(.35,fract(th*3.82+t*.25)); iris+=ring*vec3(.5,1.6,2.4);
 vec3 c=mix(iris,w,smoothstep(.97,1.05,q)); c=mix(vec3(.004,.008,.014),c,smoothstep(pupil-.03,pupil+.03,q)); gl_FragColor=vec4(c*lit*1.1+iris*.25*step(q,1.),1.); }` })));
    const glass = new THREE.Mesh(new THREE.SphereGeometry(1.012, 64, 48), new THREE.MeshPhysicalMaterial({ transparent: true, opacity: 0.16, roughness: 0.03, metalness: 0, clearcoat: 1, color: '#ffffff', envMapIntensity: 2.2 })); this.ball.add(glass);
    this.add(this.ball);
    this.rings = [1.42, 1.62, 1.86].map((r, i) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.006 + i * 0.002, 6, 140, Math.PI * (1.55 - i * 0.35)), glow(CYAN, 1.7)); this.add(m); return m; });
  }
  update(t, yaw, pitch) { this.u.t.value = t; this.u.pupil.value = 0.31 + 0.025 * Math.sin(t * 1.1); this.ball.rotation.set(-pitch, yaw, 0); this.rings.forEach((r, i) => { r.rotation.z = t * (0.35 - i * 0.24) + i * 2; }); }
}
