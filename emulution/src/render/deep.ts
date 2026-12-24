// The optional 3D view (three.js), loaded only when first needed. It draws the same Scene and the same scenery
// list as the 2D view; the simulation does not know it exists.
import * as THREE from "three";
import { TILES, noise } from "../engine/index.ts";
import { ITEM, LOOK, R, ROW, type Items, type Terrain } from "../host/protocol.ts";
import { BLOB_GLSL, DECOR, QUALITY, sample, type Decor, type Quality } from "./shared.ts";
import type { Camera, Renderer, Scene } from "./view.ts";

const LIFT = 230; // world units of height per unit of terrain height

/** Merges coloured primitive shapes into one small non-indexed geometry. */
function build(parts: [THREE.BufferGeometry, string, (m: THREE.Matrix4) => void][]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], c = new THREE.Color();
  for (const [g0, color, place] of parts) {
    const m = new THREE.Matrix4();
    place(m);
    const g = g0.index ? g0.toNonIndexed() : g0;
    g.applyMatrix4(m);
    g.computeVertexNormals();
    c.set(color);
    pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array);
    for (let i = 0; i < g.attributes.position.count; i++) col.push(c.r, c.g, c.b);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return out;
}
const at = (x: number, y: number, z: number, sx = 1, sy = sx, sz = sx, rz = 0, ry = 0) => (m: THREE.Matrix4) =>
  m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, rz)), new THREE.Vector3(sx, sy, sz));
let roundness = 1; // subdivisions of rounded scenery; 0 on low quality
const lump = (r = 1, d = roundness) => { const g = new THREE.IcosahedronGeometry(r, d), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 1 + 0.22 * noise(5, p.getX(i) * 2.3 + 9, p.getY(i) * 2.3 + p.getZ(i) * 1.7); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); } return g; };
const cone = (r: number, h: number, n = 7) => new THREE.ConeGeometry(r, h, n), trunk = (a: number, b: number, h: number, n = 6) => new THREE.CylinderGeometry(a, b, h, n);

/** Unit-size scenery: about 1 wide, standing on y = 0. */
const SCENERY: Record<(typeof DECOR)[number], () => THREE.BufferGeometry> = {
  broadleaf: () => build([[trunk(0.09, 0.14, 1), "#7b5a3c", at(0, 0.5, 0)], [lump(0.62), "#4b8f45", at(0, 1.45, 0)], [lump(0.46), "#6fae4e", at(0.34, 1.75, 0.14)], [lump(0.42), "#3c7c41", at(-0.36, 1.3, -0.2)], [lump(0.3), "#93c45f", at(0.05, 2.03, -0.1)]]),
  bush: () => build([[lump(0.5), "#5d9445", at(0, 0.32, 0, 1, 0.8)], [lump(0.34), "#8dbb57", at(0.34, 0.36, 0.1)], [lump(0.3), "#4d8440", at(-0.32, 0.24, 0.18)]]),
  pine: () => build([[trunk(0.08, 0.12, 0.7), "#6b4c37", at(0, 0.35, 0)], [cone(0.62, 1), "#24604d", at(0, 1, 0)], [cone(0.5, 0.9), "#2f7257", at(0, 1.55, 0)], [cone(0.34, 0.8), "#4d9170", at(0, 2.1, 0)]]),
  snowpine: () => build([[trunk(0.08, 0.12, 0.7), "#6b5348", at(0, 0.35, 0)], [cone(0.62, 1), "#4f8080", at(0, 1, 0)], [cone(0.5, 0.9), "#b9d4da", at(0, 1.55, 0)], [cone(0.34, 0.8), "#f3f9fb", at(0, 2.1, 0)]]),
  palm: () => build([[trunk(0.06, 0.1, 2), "#a07a4c", at(0.08, 1, 0, 1, 1, 1, -0.08)], ...Array.from({ length: 7 }, (_, i) => [new THREE.SphereGeometry(1, 5, 4), i % 2 ? "#5da852" : "#78bb58", (m: THREE.Matrix4) => { const a = i * 0.9; m.makeRotationY(a); m.multiply(new THREE.Matrix4().compose(new THREE.Vector3(0.52, 1.98, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -0.35)), new THREE.Vector3(0.55, 0.05, 0.14))); m.premultiply(new THREE.Matrix4().makeTranslation(0.16, 0, 0)); }] as [THREE.BufferGeometry, string, (m: THREE.Matrix4) => void])]),
  cactus: () => build([[new THREE.CapsuleGeometry(0.2, 0.9, 3, 8), "#4a8d63", at(0, 0.6, 0)], [new THREE.CapsuleGeometry(0.11, 0.3, 2, 6), "#5aa070", at(0.33, 0.8, 0)], [new THREE.CapsuleGeometry(0.1, 0.24, 2, 6), "#5aa070", at(-0.3, 0.62, 0)], [lump(0.1, 0), "#f08a8c", at(0, 1.28, 0)]]),
  rock: () => build([[lump(0.5, 0), "#a39c8e", at(0, 0.2, 0, 1, 0.7, 0.85)]]),
  boulder: () => build([[lump(0.6, 1), "#8c8680", at(0, 0.36, 0, 1, 0.9, 0.9)], [lump(0.3, 0), "#a59f96", at(0.55, 0.14, 0.3)]]),
  reed: () => build(Array.from({ length: 7 }, (_, i) => [cone(0.045, 1, 4), i % 3 ? "#8ca653" : "#b1b563", at(Math.cos(i * 0.9) * 0.3, 0.6, Math.sin(i * 0.9) * 0.3, 1, 1.1 + (i % 3) * 0.3, 1, 0.12 * Math.cos(i))])),
  deadtree: () => build([[trunk(0.04, 0.12, 1.5), "#5f4b45", at(0, 0.75, 0)], [trunk(0.02, 0.05, 0.8), "#6d5850", at(0.25, 1.2, 0, 1, 1, 1, -0.9)], [trunk(0.02, 0.05, 0.7), "#6d5850", at(-0.22, 1, 0.05, 1, 1, 1, 0.8)]]),
  flower: () => build(Array.from({ length: 4 }, (_, i) => { const x = Math.cos(i * 1.7) * 0.6, z = Math.sin(i * 1.7) * 0.6; return [[trunk(0.03, 0.03, 0.6, 4), "#5fa053", at(x, 0.3, z)], [lump(0.2, 0), i % 2 ? "#fff2e2" : "#f3bcc9", at(x, 0.68, z, 1, 0.55)]] as [THREE.BufferGeometry, string, (m: THREE.Matrix4) => void][]; }).flat()),
  fern: () => build(Array.from({ length: 6 }, (_, i) => [cone(0.1, 0.9, 4), i % 2 ? "#4a9156" : "#66ab60", (m: THREE.Matrix4) => { m.makeRotationY(i * 1.05); m.multiply(new THREE.Matrix4().makeRotationZ(-1)); m.multiply(new THREE.Matrix4().makeTranslation(0, 0.5, 0)); }])),
};

const BLOB_ATTR = ["aPos", "aLook", "aLook2", "aLook3", "aState", "aMisc"] as const;

export class DeepRenderer implements Renderer {
  private r: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam3 = new THREE.PerspectiveCamera(46, 1, 2, 5000);
  private sun = new THREE.DirectionalLight(0xffffff, 2.6);
  private sky = new THREE.HemisphereLight(0xcfe6ff, 0x7c7a55, 1.7);
  private quality: Quality;
  private uni = { uTime: { value: 0 }, uDay: { value: 1 }, uSun: { value: new THREE.Vector3(0.4, 0.8, 0.3) }, uFog: { value: new THREE.Color() }, uFogRange: { value: new THREE.Vector2(500, 1500) }, uStorm: { value: 0 }, uTail: { value: 0 } };
  private land: THREE.Mesh | null = null; private water: THREE.Mesh | null = null; private dome: THREE.Mesh;
  private trees: { mesh: THREE.InstancedMesh; list: Decor[] }[] = [];
  private grass: THREE.InstancedMesh | null = null; private grassAt = new THREE.Vector2(1e9, 0);
  private bodies: THREE.Mesh[] = []; private tails!: THREE.Mesh; private feelers!: THREE.Mesh; private shadows!: THREE.InstancedMesh;
  private food!: THREE.InstancedMesh; private meat!: THREE.InstancedMesh; private hazard: THREE.Mesh[] = []; private rain!: THREE.LineSegments;
  private t: Terrain | null = null; private decor: Decor[] = []; private itemsData: Items | null = null; private ground: ImageData | null = null;
  private w = 1; private h = 1; private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private v = new THREE.Vector3(); private s = new THREE.Vector3(); private up = new THREE.Vector3(0, 1, 0);
  private ray = new THREE.Raycaster(); private focus = new THREE.Vector3(); private itemFocus = new THREE.Vector2(1e9, 0);

  constructor(canvas: HTMLCanvasElement, quality: Quality) {
    this.quality = quality;
    this.r = new THREE.WebGLRenderer({ canvas, antialias: quality !== "low", powerPreference: "default" });
    this.r.outputColorSpace = THREE.SRGBColorSpace;
    this.r.toneMapping = THREE.ACESFilmicToneMapping;
    this.r.toneMappingExposure = 1.12;
    this.scene.add(this.sun, this.sun.target, this.sky);
    this.scene.fog = new THREE.Fog(0xbfd9e0, 400, 1500);
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(3800, 20, 12), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false, uniforms: this.uni,
      vertexShader: `varying vec3 d; void main() { d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 d; uniform vec3 uFog, uSun; uniform float uDay, uStorm; void main() {
        vec3 top = mix(vec3(0.03, 0.05, 0.14), vec3(0.24, 0.50, 0.80), uDay); vec3 c = mix(uFog, mix(top, uFog * 0.7, uStorm * 0.7), smoothstep(-0.02, 0.5, d.y));
        float s = max(dot(normalize(d), normalize(uSun)), 0.0); c += vec3(1.0, 0.85, 0.6) * (pow(s, 350.0) * 1.4 + pow(s, 12.0) * 0.14) * (1.0 - uStorm);
        gl_FragColor = vec4(c, 1.0); #include <colorspace_fragment>
      }`.replace(" #include", "\n#include"),
    }));
    this.scene.add(this.dome);
    this.makeLife();
  }

  // --- organisms ----------------------------------------------------------------------------------
  private blobMaterial(part: "body" | "tail" | "feeler"): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: this.uni, defines: { PART: part === "body" ? 0 : part === "tail" ? 1 : 2, DETAIL: this.quality === "low" ? 0 : 1 },
      vertexShader: /* glsl */ `
        attribute vec4 aPos, aLook, aLook2, aLook3, aState; attribute vec4 aMisc; // aPos: x height z radius | aState: heading speed turn energy | aMisc: seed pain call rest
        uniform float uTime; varying vec3 vN, vP, vW; varying vec4 vLook, vLook2, vLook3, vMisc; varying float vE, vK;
        ${BLOB_GLSL}
        vec2 body(float a) { return vec2(outline(a, aLook, aMisc.x, uTime, 0.35 + clamp(aState.y / 60.0, 0.0, 1.0)), 0.0); }
        vec3 shape(vec3 n) { // n: unit sphere, x forward, y up
          float r = mix(1.0, body(atan(n.z, n.x)).x, 1.0 - n.y * n.y);
          vec3 p = n * r;
          #if DETAIL > 0
          p += n * 0.03 * sin(n.x * 5.0 + uTime * 2.1 + aMisc.x * 20.0) * sin(n.y * 4.0 - uTime * 1.6);
          #endif
          if (aLook2.y > 0.2) { // spines
            float k = 9.0 + floor(aLook2.y * 5.0); float s = cos(atan(n.z, n.x) * k) * cos(asin(clamp(n.y, -1.0, 1.0)) * k);
            p += n * (0.10 + 0.55 * aLook2.y) * pow(max(s, 0.0), 5.0) * smoothstep(-0.4, 0.1, n.y);
          }
          float el = 1.0 + 0.55 * aLook.y, fast = clamp(aState.y / 90.0, 0.0, 1.0), sq = 1.0 + 0.16 * fast + 0.05 * fast * sin(uTime * 9.0 + aMisc.x * 40.0);
          float squat = aMisc.w > 0.5 ? 0.72 : 0.88 + 0.05 * sin(uTime * 1.8 + aMisc.x * 11.0);
          p *= vec3(sqrt(el) * sq, squat / sqrt(sq), 1.0 / (sqrt(el) * sq));
          p.y = max(p.y, -0.62 + 0.12 * p.y); // settles on the ground like a drop
          return p;
        }
        void main() {
          vLook = aLook; vLook2 = aLook2; vLook3 = aLook3; vMisc = aMisc; vE = aState.w; vK = 0.0;
          vec3 p, n;
          #if PART == 0
            vec3 u = normalize(position); vP = u; p = shape(u);
            vec3 t1 = normalize(abs(u.y) < 0.95 ? cross(u, vec3(0.0, 1.0, 0.0)) : vec3(1.0, 0.0, 0.0)), t2 = cross(u, t1); float e = 0.05;
            n = normalize(cross(shape(normalize(u + t2 * e)) - p, shape(normalize(u + t1 * e)) - p)); if (dot(n, u) < 0.0) n = -n;
          #elif PART == 1 // tail along -x
            float k = position.x; vK = k; float L = (0.5 + 1.7 * aLook.w) * step(0.22, aLook.w);
            float th = mix(0.17, 0.03, k); p = vec3(-(0.75 + k * L), position.y * th - 0.12, position.z * th + 0.3 * k * sin(k * 7.0 - uTime * (3.0 + aState.y * 0.1) + aMisc.x * 30.0)) * step(0.01, L);
            n = normalize(vec3(0.0, position.y, position.z)); vP = n;
          #else // feelers, side in uv.x
            float k = position.x, sd = uv.x; vK = k; float L = (0.55 + 1.3 * aLook2.x) * step(0.22, aLook2.x);
            float th = k > 0.9 ? 0.11 : 0.045; float sw = 0.1 * sin(uTime * 2.2 + aMisc.x * 50.0 + sd);
            p = vec3(0.7 + k * L * 0.75, 0.32 + 0.75 * L * k * (1.35 - k), sd * (0.3 + 0.42 * L * k + sw * k)) + vec3(0.0, position.y, position.z) * th + vec3(position.y * 0.0); p *= step(0.01, L);
            n = normalize(vec3(0.0, position.y, position.z)); vP = n;
          #endif
          float c = cos(aState.x), s = sin(aState.x); mat3 R = mat3(c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c);
          vec3 w = R * p * aPos.w + vec3(aPos.x, aPos.y + aPos.w * 0.62, aPos.z);
          vN = R * n; vW = w; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime, uDay, uStorm; uniform vec3 uSun, uFog; uniform vec2 uFogRange;
        varying vec3 vN, vP, vW; varying vec4 vLook, vLook2, vLook3, vMisc; varying float vE, vK;
        ${BLOB_GLSL}
        void main() {
          vec3 base = skin(vLook2.z, vLook2.w); base = pow(base, vec3(2.0)); vec3 dark = base * 0.36, pale = mix(base, vec3(1.0, 0.96, 0.86), 0.45);
          vec3 n = normalize(vN), v = normalize(cameraPosition - vW), l = normalize(uSun), c = base; float gloss = 0.5;
          #if PART == 0
            c = mix(base, pale, smoothstep(0.1, 0.9, vP.y) * 0.3);
            #if DETAIL > 0
              float mk = marking(vec2(vP.x, vP.z) * (1.25 - 0.4 * vP.y), vLook3.xy, vMisc.x); c = mix(c, vLook2.w > 0.5 ? dark * 1.4 : pale, 0.7 * mk);
            #endif
            if (vLook2.y > 0.2) { float r = length(vW - vW) ; c += r; }
            // eyes
            for (float s = -1.0; s < 2.0; s += 2.0) {
              vec3 e = normalize(vec3(0.80, 0.42, 0.44 * s)); float a = acos(clamp(dot(normalize(vP), e), -1.0, 1.0));
              if (vMisc.w > 0.5) { c = mix(c, dark * 0.5, smoothstep(0.05, 0.02, abs(normalize(vP).y - e.y + 0.02)) * step(a, 0.27)); }
              else { c = mix(c, dark * 0.7, smoothstep(0.32, 0.29, a)); c = mix(c, vec3(0.95), smoothstep(0.28, 0.26, a)); float b = acos(clamp(dot(normalize(vP), normalize(e + vec3(0.09, -0.02, -0.03 * s))), -1.0, 1.0)); c = mix(c, vec3(0.012, 0.016, 0.024), smoothstep(0.175, 0.155, b)); c = mix(c, vec3(1.0), smoothstep(0.055, 0.04, acos(clamp(dot(normalize(vP), normalize(e + vec3(0.03, 0.09, 0.05))), -1.0, 1.0)))); if (a < 0.28) gloss = 1.4; }
            }
          #elif PART == 1
            c = mix(dark, base, 0.3 + 0.6 * vK);
          #else
            c = vK > 0.88 ? pale * 1.2 : dark;
          #endif
          c = mix(c, vec3(dot(c, vec3(0.33))) * 0.9, 0.55 * smoothstep(0.35, 0.05, vE)); c = mix(c, vec3(0.8, 0.05, 0.04), 0.6 * vMisc.y);
          float wrap = clamp(dot(n, l) * 0.6 + 0.4, 0.0, 1.0), rim = pow(1.0 - max(dot(n, v), 0.0), 2.2);
          vec3 sunC = mix(vec3(0.22, 0.30, 0.62), mix(vec3(1.15, 0.70, 0.44), vec3(1.10, 1.03, 0.90), smoothstep(0.4, 0.85, uDay)), smoothstep(0.12, 0.5, uDay)) * (1.0 - 0.45 * uStorm);
          vec3 amb = mix(vec3(0.16, 0.20, 0.36), vec3(0.40, 0.47, 0.54), uDay);
          vec3 o = c * (sunC * wrap + amb * (0.55 + 0.45 * n.y));
          o += base * 0.6 * pow(max(dot(-l, v) * 0.5 + 0.5, 0.0), 2.0) * rim * uDay; // light through the edges
          o += mix(pale, vec3(0.8, 0.95, 1.0), 0.4) * rim * (0.12 + 0.34 * vLook.x) * (0.4 + 0.6 * uDay) + base * rim * 0.5 * (1.0 - uDay);
          vec3 hv = normalize(l + v); o += vec3(1.0, 0.97, 0.9) * pow(max(dot(n, hv), 0.0), 48.0) * gloss * (0.25 + uDay);
          o = mix(o, uFog, smoothstep(uFogRange.x, uFogRange.y, length(cameraPosition - vW)));
          gl_FragColor = vec4(o, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
  }

  private makeLife() {
    const Q = QUALITY[this.quality], cap = 1024;
    const instanced = (g: THREE.BufferGeometry, mat: THREE.Material) => {
      const ig = new THREE.InstancedBufferGeometry();
      ig.index = g.index;
      ig.setAttribute("position", g.attributes.position); if (g.attributes.uv) ig.setAttribute("uv", g.attributes.uv);
      for (const n of BLOB_ATTR) { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); a.setUsage(THREE.DynamicDrawUsage); ig.setAttribute(n, a); }
      ig.instanceCount = 0;
      const mesh = new THREE.Mesh(ig, mat);
      mesh.frustumCulled = false; // instances are culled one by one in draw()
      this.scene.add(mesh);
      return mesh;
    };
    const body = this.blobMaterial("body");
    // two levels of detail share one material
    this.bodies = [new THREE.IcosahedronGeometry(1, [0, 0, 8, 14, 22][Q.near]), new THREE.IcosahedronGeometry(1, [0, 3, 6][Q.far])].map((g) => instanced(g, body));
    const tube = (n: number, sides: number) => { const pos: number[] = [], uv: number[] = [], idx: number[] = []; for (const sd of [1, -1]) { const base = pos.length / 3; for (let i = 0; i <= n; i++) for (let k = 0; k < sides; k++) { const a = (k / sides) * 6.2832, tip = i === n ? 0.02 : 1; pos.push(i / n, Math.cos(a) * tip, Math.sin(a) * tip); uv.push(sd, 0); } for (let i = 0; i < n; i++) for (let k = 0; k < sides; k++) { const a = base + i * sides + k, b = base + i * sides + ((k + 1) % sides); idx.push(a, b, a + sides, b, b + sides, a + sides); } } const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g; };
    const sideless = this.blobMaterial("tail"), fm = this.blobMaterial("feeler");
    sideless.side = fm.side = THREE.DoubleSide;
    this.tails = instanced(tube(this.quality === "low" ? 6 : 14, 5), sideless);
    this.feelers = instanced(tube(this.quality === "low" ? 5 : 10, 5), fm);

    const disc = new THREE.CircleGeometry(1, 18); disc.rotateX(-Math.PI / 2);
    const fade = document.createElement("canvas"); fade.width = fade.height = 64;
    const g = fade.getContext("2d")!, gr = g.createRadialGradient(32, 32, 4, 32, 32, 32); gr.addColorStop(0, "rgba(8,20,24,.62)"); gr.addColorStop(0.6, "rgba(8,20,24,.34)"); gr.addColorStop(1, "rgba(8,20,24,0)"); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    this.shadows = new THREE.InstancedMesh(disc, new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(fade), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), cap);

    const petals: [THREE.BufferGeometry, string, (m: THREE.Matrix4) => void][] = [[trunk(0.07, 0.09, 0.5, 5), "#4f9a5c", at(0, 0.25, 0)], [lump(0.3, 1), "#8dbdff", at(0, 0.62, 0)]];
    for (let i = 0; i < 6; i++) petals.push([new THREE.SphereGeometry(1, 6, 4), i % 2 ? "#3a78dc" : "#5b96ee", (m) => { m.makeRotationY(i * 1.047); m.multiply(new THREE.Matrix4().compose(new THREE.Vector3(0.52, 0.55, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0.35)), new THREE.Vector3(0.4, 0.09, 0.24))); }]);
    const paint = () => this.sway(new THREE.MeshLambertMaterial({ vertexColors: true }), 0.05);
    this.food = new THREE.InstancedMesh(build(petals), paint(), 2400);
    this.meat = new THREE.InstancedMesh(build([[lump(0.6, 1), "#c4645f", at(0, 0.25, 0, 1, 0.6, 0.8)], [new THREE.CapsuleGeometry(0.1, 0.9, 2, 5), "#f7ead8", at(0.1, 0.5, 0, 1, 1, 1, 1.2)]]), new THREE.MeshLambertMaterial({ vertexColors: true }), 1200);
    for (const m of [this.shadows, this.food, this.meat]) { m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.scene.add(m); }
    this.food.castShadow = this.meat.castShadow = Q.shadows;

    const drops = QUALITY[this.quality].particles, dp = new Float32Array(drops * 6);
    for (let i = 0; i < drops; i++) { const x = Math.random() * 500 - 250, y = Math.random() * 260, z = Math.random() * 500 - 250; dp.set([x, y, z, x + 1.5, y + 11, z], i * 6); }
    this.rain = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(dp, 3)), new THREE.LineBasicMaterial({ color: 0xdcecff, transparent: true, opacity: 0.45 }));
    this.rain.frustumCulled = false; this.rain.visible = false;
    this.scene.add(this.rain);
  }

  /** Adds wind to a standard material: sway grows with height above the instance's foot. */
  private sway<M extends THREE.Material>(m: M, amount: number): M {
    m.onBeforeCompile = (s) => {
      s.uniforms.uTime = this.uni.uTime; s.uniforms.uStorm = this.uni.uStorm;
      s.vertexShader = "uniform float uTime, uStorm;\n" + s.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
        #ifdef USE_INSTANCING
        { float k = position.y * position.y * ${amount.toFixed(3)} * (1.0 + 2.0 * uStorm); vec2 o = instanceMatrix[3].xz; transformed.x += k * sin(uTime * 1.5 + o.x * 0.05 + o.y * 0.03); transformed.z += k * cos(uTime * 1.2 + o.y * 0.06); }
        #endif`);
    };
    return m;
  }

  // --- world ---------------------------------------------------------------------------------------
  heightAt(x: number, y: number): number {
    if (!this.t) return 0;
    const h = (sample(this.t.height, x / this.t.size, y / this.t.size) - this.t.sea) * LIFT;
    return h + (h > 1 ? noise(3, x * 0.03, y * 0.03) * Math.min(3, h * 0.2) : 0);
  }

  private shapes = new Map<string, THREE.BufferGeometry>();
  private shape(name: (typeof DECOR)[number]): THREE.BufferGeometry {
    const key = name + roundness;
    let g = this.shapes.get(key);
    if (!g) this.shapes.set(key, (g = SCENERY[name]()));
    return g;
  }

  private built: { quality: Quality; seed: string; res: number } | null = null;
  private groundTex: THREE.DataTexture | null = null; private heightTex: THREE.DataTexture | null = null;
  /** After an edit to the land: moves the existing vertices and repaints, instead of building the scene again. */
  private refresh(t: Terrain, ground: ImageData, decor: Decor[]) {
    const old = this.t!.height;
    this.t = t; this.decor = decor; this.ground = ground;
    const geo = this.land!.geometry, p = geo.attributes.position, tile = TILES / t.size;
    let moved = false;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), u = Math.min(TILES - 1, Math.max(0, Math.round(x * tile - 0.5))), v = Math.min(TILES - 1, Math.max(0, Math.round(z * tile - 0.5)));
      let same = true;
      for (let dy = -1; dy < 2 && same; dy++) for (let dx = -1; dx < 2; dx++) { const k = Math.min(TILES - 1, Math.max(0, v + dy)) * TILES + Math.min(TILES - 1, Math.max(0, u + dx)); if (old[k] !== t.height[k]) { same = false; break; } }
      if (!same) { p.setY(i, this.heightAt(x, z)); moved = true; }
    }
    if (moved) { p.needsUpdate = true; geo.computeVertexNormals(); (this.heightTex!.image.data as Float32Array).set(t.height); this.heightTex!.needsUpdate = true; }
    const d = this.groundTex!.image.data as Uint8Array;
    for (let i = 0; i < d.length; i++) if (i % 4 !== 3) d[i] = ground.data[i];
    this.groundTex!.needsUpdate = true;
    this.trees.forEach((x, k) => { x.list = decor.filter((o) => o.kind === k); });
    this.grassAt.set(1e9, 0); this.itemFocus.set(1e9, 0);
  }

  setTerrain(t: Terrain, ground: ImageData, decor: Decor[]) {
    if (this.t && this.built && this.built.quality === this.quality && this.built.seed === t.spec.seed && this.t.size === t.size && this.t.spec.climate === t.spec.climate && this.built.res === ground.width) { this.refresh(t, ground, decor); return; }
    this.t = t; this.decor = decor; this.ground = ground;
    this.heightTex?.dispose();
    for (const m of [this.land, this.water, this.grass, ...this.trees.map((x) => x.mesh)]) if (m) { this.scene.remove(m); (m as any).dispose?.(); (m.material as THREE.Material).dispose(); if (![...this.shapes.values()].includes(m.geometry)) m.geometry.dispose(); }
    (this.land?.material as THREE.MeshLambertMaterial | undefined)?.map?.dispose();
    const Q = QUALITY[this.quality], n = Q.segments, geo = new THREE.PlaneGeometry(t.size, t.size, n, n);
    geo.rotateX(-Math.PI / 2);
    geo.translate(t.size / 2, 0, t.size / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, this.heightAt(p.getX(i), p.getZ(i)));
    geo.computeVertexNormals();
    const tex = new THREE.DataTexture(new Uint8Array(ground.data.map((v, i) => (i % 4 === 3 ? 255 : v)).buffer), ground.width, ground.height);
    tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.anisotropy = this.quality === "low" ? 1 : 4; tex.needsUpdate = true;
    const mat = new THREE.MeshLambertMaterial({ map: tex });
    mat.onBeforeCompile = (s) => { // texture rows run with +z, and close ground gets fine grain
      s.vertexShader = s.vertexShader.replace("#include <uv_vertex>", `#include <uv_vertex>\n vMapUv = vec2(position.x, position.z) / ${t.size.toFixed(1)};`);
      if (this.quality !== "low") s.fragmentShader = s.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>
        { vec2 w = vMapUv * ${t.size.toFixed(1)}; vec2 i = floor(w * 0.7), f = fract(w * 0.7); f = f * f * (3.0 - 2.0 * f);
          #define HH(q) fract(sin(dot(q, vec2(12.9898, 78.233))) * 43758.5453)
          float g = mix(mix(HH(i), HH(i + vec2(1, 0)), f.x), mix(HH(i + vec2(0, 1)), HH(i + vec2(1, 1)), f.x), f.y); diffuseColor.rgb *= 0.88 + 0.24 * g; }`);
    };
    this.land = new THREE.Mesh(geo, mat);
    this.land.receiveShadow = Q.shadows;
    const ht = new THREE.DataTexture(t.height.slice(), TILES, TILES, THREE.RedFormat, THREE.FloatType);
    ht.magFilter = ht.minFilter = this.r.extensions.has("OES_texture_float_linear") ? THREE.LinearFilter : THREE.NearestFilter; ht.needsUpdate = true;
    const wg = new THREE.PlaneGeometry(t.size * 5, t.size * 5, 1, 1); wg.rotateX(-Math.PI / 2); wg.translate(t.size / 2, 0, t.size / 2);
    this.water = new THREE.Mesh(wg, new THREE.ShaderMaterial({
      transparent: true, uniforms: { ...this.uni, uH: { value: ht }, uSize: { value: t.size }, uSea: { value: t.sea } },
      vertexShader: `varying vec3 w; void main() { w = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 w; uniform sampler2D uH; uniform float uSize, uSea, uTime, uDay, uStorm; uniform vec3 uSun, uFog; uniform vec2 uFogRange;
        float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
        float wave(vec2 p) { return n2(p * 0.05 + uTime * vec2(0.22, 0.13)) + 0.5 * n2(p * 0.13 - uTime * vec2(0.3, 0.1)); }
        void main() {
          vec2 uv = w.xz / uSize; float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
          float d = mix(0.25, uSea - texture2D(uH, clamp(uv, 0.0, 1.0)).r, inside), k = clamp(d * 6.0, 0.0, 1.0), e = 1.2;
          float a = wave(w.xz); vec3 n = normalize(vec3((a - wave(w.xz + vec2(e, 0.0))) * 1.3, 1.0, (a - wave(w.xz + vec2(0.0, e))) * 1.3));
          vec3 v = normalize(cameraPosition - w); float fr = pow(1.0 - max(dot(n, v), 0.0), 3.5);
          vec3 c = mix(vec3(0.16, 0.56, 0.54), vec3(0.02, 0.14, 0.24), smoothstep(0.0, 0.8, k)) * (0.18 + 0.95 * uDay);
          c = mix(c, uFog, fr * 0.7); c += vec3(1.0, 0.92, 0.75) * pow(max(dot(reflect(-normalize(uSun), n), v), 0.0), 90.0) * 1.6 * uDay * (1.0 - uStorm);
          float foam = smoothstep(0.013, 0.002, abs(d - 0.004 - 0.005 * sin(uTime * 0.8 + a * 6.0))) * inside; c = mix(c, vec3(0.9, 0.96, 0.95) * (0.3 + 0.7 * uDay), foam * 0.7);
          c = mix(c, uFog, smoothstep(uFogRange.x, uFogRange.y, length(cameraPosition - w)));
          gl_FragColor = vec4(c, mix(0.50, 0.95, k) + foam * 0.3);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.groundTex = tex; this.heightTex = ht; this.built = { quality: this.quality, seed: t.spec.seed, res: ground.width };
    this.water.position.y = 0.4;
    this.scene.add(this.land, this.water);

    roundness = this.quality === "low" ? 0 : 1;
    this.trees = DECOR.map((name, k) => {
      const list = decor.filter((d) => d.kind === k), mesh = new THREE.InstancedMesh(this.shape(name), this.sway(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: false }), /rock|boulder|cactus/.test(name) ? 0 : 0.012), Math.max(24, Math.ceil(list.length * 1.25))); // room for what new land may bring
      mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = Q.shadows;
      this.scene.add(mesh);
      return { mesh, list };
    });
    if (Q.grass) {
      const blades: number[] = [];
      for (let i = 0; i < 4; i++) { const a = i * 1.6, x = Math.cos(a) * 1.3 * (i % 2 ? 1 : 0.4), z = Math.sin(a) * 1.3, dx = Math.cos(a + 1.2) * 0.42, dz = Math.sin(a + 1.2) * 0.42, h = 2.7 + (i % 3) * 0.9; blades.push(x - dx, 0, z - dz, x + dx, 0, z + dz, x + Math.cos(a) * 0.9, h, z + Math.sin(a) * 0.9); const q = blades.slice(-9); blades.push(...q.slice(3, 6), ...q.slice(0, 3), ...q.slice(6)); } // both windings, so that both sides are lit from above
      const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(blades, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(blades.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      this.grass = new THREE.InstancedMesh(g, this.sway(new THREE.MeshLambertMaterial({ color: 0xffffff }), 0.05), Q.grass);
      this.grass.setColorAt(0, new THREE.Color(1, 1, 1));
      this.grass.frustumCulled = false; this.grass.count = 0; this.grass.receiveShadow = Q.shadows;
      this.scene.add(this.grass);
    } else this.grass = null;
    this.grassAt.set(1e9, 0); this.itemFocus.set(1e9, 0);
  }

  /** Scenery and grass exist only around the camera; the lists are refreshed when it has moved on. */
  private populate(range: number) {
    const f = this.focus, t = this.t!, d = new THREE.Color();
    if (Math.hypot(f.x - this.grassAt.x, f.z - this.grassAt.y) < range * 0.12) return;
    this.grassAt.set(f.x, f.z);
    const reach = { low: 1.05, medium: 1.25, high: 1.5 }[this.quality];
    for (const { mesh, list } of this.trees) {
      let n = 0;
      const room = mesh.instanceMatrix.count;
      for (const o of list) {
        if (n >= room) break;
        if (Math.abs(o.x - f.x) > range * reach || Math.abs(o.y - f.z) > range * reach) continue;
        this.m.compose(this.v.set(o.x, this.heightAt(o.x, o.y) - 0.5, o.y), this.q.setFromAxisAngle(this.up, o.turn), this.s.setScalar(o.size * 0.95));
        mesh.setMatrixAt(n, this.m);
        mesh.setColorAt(n++, d.setScalar(o.shade));
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    if (this.grass && this.ground) {
      const g = this.ground, cell = Math.max(4, (range * 1.1) / Math.sqrt(QUALITY[this.quality].grass)), half = Math.floor(Math.sqrt(QUALITY[this.quality].grass) / 2);
      let n = 0;
      for (let j = -half; j < half; j++) for (let i = -half; i < half; i++) {
        const gx = Math.round(f.x / cell) + i, gz = Math.round(f.z / cell) + j, r1 = noise(9, gx * 0.71, gz * 0.63), r2 = noise(8, gx * 0.57, gz * 0.83);
        const x = (gx + r1) * cell, z = (gz + r2) * cell;
        if (x < 0 || z < 0 || x >= t.size || z >= t.size) continue;
        const tile = Math.floor((z / t.size) * TILES) * TILES + Math.floor((x / t.size) * TILES), b = t.biome[tile];
        if (b < 3 || b === 6 || b === 7 || b === 9 || (b === 8 && r1 < 0.25)) continue;
        const px = (Math.floor((z / t.size) * g.height) * g.width + Math.floor((x / t.size) * g.width)) * 4;
        this.m.compose(this.v.set(x, this.heightAt(x, z) - 0.2, z), this.q.setFromAxisAngle(this.up, r1 * 12), this.s.setScalar(1 + r2 * 0.7));
        this.grass.setMatrixAt(n, this.m);
        this.grass.setColorAt(n++, d.setRGB(g.data[px] / 255, g.data[px + 1] / 255, g.data[px + 2] / 255, THREE.SRGBColorSpace).multiplyScalar(1.18 + r2 * 0.4));
      }
      this.grass.count = n;
      this.grass.instanceMatrix.needsUpdate = true;
      if (this.grass.instanceColor) this.grass.instanceColor.needsUpdate = true;
    }
  }

  setItems(i: Items) { this.itemsData = i; this.itemFocus.set(1e9, 0); }
  private placeItems(range: number) {
    const it = this.itemsData;
    if (!it || Math.hypot(this.focus.x - this.itemFocus.x, this.focus.z - this.itemFocus.y) < range * 0.1) return;
    this.itemFocus.set(this.focus.x, this.focus.z);
    let a = 0, b = 0;
    for (let i = 0; i < it.count; i++) {
      const o = i * ITEM, x = it.data[o], y = it.data[o + 1];
      if (Math.abs(x - this.focus.x) > range * 1.4 || Math.abs(y - this.focus.z) > range * 1.4) continue;
      const meat = it.data[o + 4] === 2, size = meat ? 8 + 8 * it.data[o + 3] : 5 + 9 * it.data[o + 3], mesh = meat ? this.meat : this.food;
      if ((meat ? b : a) >= mesh.instanceMatrix.count) continue;
      this.m.compose(this.v.set(x, this.heightAt(x, y) - 0.3, y), this.q.setFromAxisAngle(this.up, (x * 7 + y * 3) % 6.28), this.s.setScalar(size));
      mesh.setMatrixAt(meat ? b++ : a++, this.m);
    }
    this.food.count = a; this.meat.count = b;
    this.food.instanceMatrix.needsUpdate = this.meat.instanceMatrix.needsUpdate = true;
  }

  setQuality(q: Quality) {
    if (q === this.quality) return;
    this.quality = q;
    for (const m of [...this.bodies, this.tails, this.feelers, this.shadows, this.food, this.meat, this.rain]) { this.scene.remove(m); m.geometry.dispose(); }
    this.makeLife();
    if (this.t) this.setTerrain(this.t, this.ground!, this.decor);
  }
  resize(w: number, h: number, dpr: number) { this.w = w; this.h = h; this.r.setPixelRatio(dpr); this.r.setSize(w, h, false); this.cam3.aspect = w / h; this.cam3.updateProjectionMatrix(); }

  private aim(cam: Camera) {
    // the distance at which one world unit covers `zoom` pixels, so 2D and 3D frame the same ground
    const dist = this.h / (2 * Math.tan((this.cam3.fov * Math.PI) / 360) * cam.zoom), pitch = Math.PI / 2 - cam.pitch;
    this.focus.set(cam.x, Math.max(0, this.heightAt(cam.x, cam.y)) + 6, cam.y);
    const flat = Math.cos(pitch) * dist;
    this.cam3.position.set(this.focus.x + Math.sin(cam.yaw) * flat, this.focus.y + Math.sin(pitch) * dist, this.focus.z + Math.cos(cam.yaw) * flat);
    const floor = this.heightAt(this.cam3.position.x, this.cam3.position.z) + 9;
    if (this.cam3.position.y < Math.max(floor, 8)) this.cam3.position.y = Math.max(floor, 8);
    this.cam3.up.set(-Math.sin(cam.yaw) * Math.sin(pitch), Math.cos(pitch), -Math.cos(cam.yaw) * Math.sin(pitch));
    this.cam3.lookAt(this.focus);
    this.cam3.updateMatrixWorld();
    return dist;
  }

  draw(scene: Scene, cam: Camera, now: number) {
    if (!this.t) return;
    const f = scene.current, day = f?.daylight ?? 1, storm = f?.weather === "storm" ? 1 : (f?.intensity ?? 0) * 0.5, dist = this.aim(cam), range = Math.max(260, dist * 1.7);
    const u = this.uni, time = (now / 1000) % 3600;
    u.uTime.value = time; u.uDay.value = day; u.uStorm.value = storm;
    const angle = 0.9 + 1.2 * (1 - day);
    u.uSun.value.set(Math.cos(angle) * 0.75, 0.35 + 0.65 * day, 0.42).normalize();
    u.uFog.value.setRGB(0.07 + 0.60 * day, 0.10 + 0.69 * day, 0.20 + 0.60 * day).multiplyScalar(1 - 0.3 * storm);
    u.uFogRange.value.set(range * (1.3 - 0.4 * storm), range * (2.7 - 0.8 * storm));
    const fog = this.scene.fog as THREE.Fog; fog.color.copy(u.uFog.value); fog.near = u.uFogRange.value.x; fog.far = u.uFogRange.value.y;
    this.sun.color.setRGB(1, 0.72 + 0.24 * day, 0.5 + 0.36 * day); this.sun.intensity = (0.25 + 2.05 * day) * (1 - 0.5 * storm);
    this.sky.intensity = 0.5 + 0.95 * day; this.sky.color.setRGB(0.45 + 0.36 * day, 0.56 + 0.34 * day, 0.95);
    this.sun.position.copy(this.focus).addScaledVector(u.uSun.value, 500); this.sun.target.position.copy(this.focus); this.sun.target.updateMatrixWorld();
    const shade = QUALITY[this.quality].shadows;
    if (this.r.shadowMap.enabled !== shade) { this.r.shadowMap.enabled = shade; this.r.shadowMap.type = THREE.PCFSoftShadowMap; this.sun.castShadow = shade; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 1.2; }
    if (shade) { const c = this.sun.shadow.camera, k = Math.min(520, range * 0.85); if (Math.abs(c.right - k) > 20) { c.left = c.bottom = -k; c.right = c.top = k; c.near = 10; c.far = 1200; c.updateProjectionMatrix(); } }
    this.dome.position.copy(this.cam3.position);
    this.populate(range);
    this.placeItems(range);
    this.fill(scene, dist, range);

    const hz = f?.hazards ?? [];
    while (this.hazard.length < hz.length) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.08, 1, 28, 1, true), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uTime: u.uTime, uKind: { value: 0 }, uFade: { value: 1 } }, vertexShader: `varying vec2 t; void main() { t = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying vec2 t; uniform float uTime, uKind, uFade; float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); } float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
          void main() { float v = n(vec2(t.x * 34.0, t.y * 3.0 - uTime * 2.6)) * 0.7 + n(vec2(t.x * 70.0, t.y * 7.0 - uTime * 4.0)) * 0.3; float k = smoothstep(t.y * 1.25, t.y * 1.25 + 0.3, v) * smoothstep(0.0, 0.06, t.y + 0.02); vec3 c = uKind < 0.5 ? mix(vec3(0.95, 0.22, 0.04), vec3(1.0, 0.88, 0.42), v * (1.2 - t.y)) : uKind < 1.5 ? vec3(0.65, 0.88, 0.92) : vec3(0.70, 0.76, 0.84); gl_FragColor = vec4(c, k * uFade * (uKind < 0.5 ? 0.85 : 0.5)); }` }));
      this.scene.add(m); this.hazard.push(m);
    }
    this.hazard.forEach((m, i) => { m.visible = i < hz.length; if (!m.visible) return; const h = hz[i], mat = m.material as THREE.ShaderMaterial, tall = h.type === 1 ? 16 : h.type === 0 ? 46 : 120; m.position.set(h.x, Math.max(0, this.heightAt(h.x, h.y)) + tall / 2 - 5, h.y); m.scale.set(h.radius, tall, h.radius); mat.uniforms.uKind.value = h.type; mat.uniforms.uFade.value = h.fade; });
    this.rain.visible = !!f && f.weather !== "clear";
    if (this.rain.visible) { this.rain.position.set(this.focus.x, this.focus.y - ((time * 260) % 260) + 40, this.focus.z); }
    this.r.render(this.scene, this.cam3);
  }

  /** Copies visible organisms into the instance buffers: near ones into the detailed mesh, others into the simple one. */
  private fill(scene: Scene, dist: number, range: number) {
    const frustum = new THREE.Frustum().setFromProjectionMatrix(this.m.multiplyMatrices(this.cam3.projectionMatrix, this.cam3.matrixWorldInverse)), ball = new THREE.Sphere();
    const get = (m: THREE.Mesh) => BLOB_ATTR.map((n) => (m.geometry.attributes[n] as THREE.InstancedBufferAttribute).array as Float32Array);
    const sets = [this.bodies[0], this.bodies[1], this.tails, this.feelers].map(get), n = [0, 0, 0, 0];
    let sh = 0;
    for (let i = 0; i < scene.count; i++) {
      const o = i * ROW, x = scene.rows[o + R.x], y = scene.rows[o + R.y], r = scene.rows[o + R.radius] * scene.born[i], g = Math.max(this.heightAt(x, y), -r * 0.7);
      ball.set(this.v.set(x, g + r, y), r * 3);
      if (!frustum.intersectsSphere(ball)) continue;
      const away = this.v.distanceTo(this.cam3.position);
      if (away > range * 2.7) continue;
      const l = i * LOOK, k = scene.looks, flags = scene.rows[o + R.flags];
      const vals = [
        [x, g, y, r], [k[l] / 255, k[l + 1] / 255, k[l + 2] / 255, k[l + 3] / 255], [k[l + 4] / 255, k[l + 5] / 255, k[l + 6] / 255, k[l + 7] / 255], [k[l + 8] / 255, k[l + 9] / 255, (flags >> 1) & 3, 0],
        [scene.rows[o + R.heading], scene.rows[o + R.speed], scene.rows[o + R.turn], scene.rows[o + R.energy]],
        [(scene.rows[o] * 0.61803) % 1, scene.rows[o + R.pain], Math.max(scene.rows[o + R.callA], scene.rows[o + R.callB]), (flags >> 13) & 1],
      ];
      const put = (s: number) => { if (n[s] >= 1024) return; const q = n[s]++ * 4; vals.forEach((v, a) => sets[s][a].set(v, q)); };
      put(away < Math.max(260, dist * 1.15) ? 0 : 1);
      if (k[l + 3] > 56 && away < range * 1.4) put(2);
      if (k[l + 4] > 56 && away < range * 1.4) put(3);
      if (sh < 1024 && g > -2) { this.m.makeScale(r * 1.55, 1, r * 1.55); this.m.setPosition(x - 2, g + 0.6, y - 1); this.shadows.setMatrixAt(sh++, this.m); }
    }
    [this.bodies[0], this.bodies[1], this.tails, this.feelers].forEach((m, s) => {
      (m.geometry as THREE.InstancedBufferGeometry).instanceCount = n[s];
      m.visible = n[s] > 0;
      for (const a of BLOB_ATTR) { const at2 = m.geometry.attributes[a] as THREE.InstancedBufferAttribute; at2.clearUpdateRanges(); at2.addUpdateRange(0, n[s] * 4); at2.needsUpdate = true; }
    });
    this.shadows.count = sh; this.shadows.instanceMatrix.needsUpdate = true;
  }

  project(x: number, y: number, lift = 0): [number, number] | null {
    this.v.set(x, Math.max(0, this.heightAt(x, y)) + lift, y).project(this.cam3);
    return this.v.z > 1 ? null : [((this.v.x + 1) / 2) * this.w, ((1 - this.v.y) / 2) * this.h];
  }
  unproject(px: number, py: number): [number, number] | null {
    if (!this.land) return null;
    this.ray.setFromCamera(new THREE.Vector2((px / this.w) * 2 - 1, 1 - (py / this.h) * 2), this.cam3);
    const o = this.ray.ray.origin, d = this.ray.ray.direction;
    for (let s = 0, i = 0; i < 260; i++) { // march to the ground: far cheaper than testing every triangle
      const x = o.x + d.x * s, y = o.y + d.y * s, z = o.z + d.z * s, gap = y - Math.max(0, this.heightAt(x, z));
      if (gap < 1) return [x, z];
      s += Math.max(1.5, gap * 0.5);
    }
    return null;
  }
  /** Blocks until the GPU has finished: only for measuring. */
  finish() { const gl = this.r.getContext(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); }
  info() { return { calls: this.r.info.render.calls, triangles: this.r.info.render.triangles, geometries: this.r.info.memory.geometries, textures: this.r.info.memory.textures }; }
  dispose() { this.r.dispose(); this.r.forceContextLoss(); }
}
