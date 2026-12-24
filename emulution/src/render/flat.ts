// The 2D view: WebGL2, five draw calls for the whole world. Everything that moves is animated in shaders.
import { TILES } from "../engine/index.ts";
import { ITEM, LOOK, R, ROW, type Items, type Terrain } from "../host/protocol.ts";
import { paintAtlas, FOOD_CELL, GRID, MEAT_CELL } from "./atlas.ts";
import { Batch, program } from "./gl.ts";
import { BLOB_GLSL, type Decor, type Quality } from "./shared.ts";
import type { Camera, Renderer, Scene } from "./view.ts";

const HEAD = /* glsl */ `
uniform vec2 uCam; uniform vec2 uScale; uniform float uTime; uniform float uDay; uniform float uStorm;
vec4 place(vec2 w) { return vec4((w - uCam) * uScale, 0.0, 1.0); }
`;
const LIGHT = /* glsl */ `
vec3 lit(vec3 c, float day, float storm) {
  vec3 night = c * vec3(0.34, 0.42, 0.66) + vec3(0.01, 0.02, 0.06);
  vec3 dusk = c * vec3(1.06, 0.88, 0.8);
  vec3 r = mix(night, mix(dusk, c, smoothstep(0.45, 0.85, day)), smoothstep(0.12, 0.6, day));
  return mix(r, r * vec3(0.72, 0.78, 0.86), storm * 0.7);
}
`;
const NOISE = /* glsl */ `
float h21(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
vec2 ro(vec2 p) { return mat2(0.80, 0.60, -0.60, 0.80) * p; } // off-axis sampling hides the noise lattice
`;

export class FlatRenderer implements Renderer {
  private gl: WebGL2RenderingContext;
  private canvas: HTMLCanvasElement;
  private quad!: WebGLBuffer;
  private ground!: ReturnType<typeof program>; private sprite!: ReturnType<typeof program>; private blob!: ReturnType<typeof program>; private haze!: ReturnType<typeof program>; private rain!: ReturnType<typeof program>;
  private decor!: Batch; private items!: Batch; private blobs!: Batch; private hazards!: Batch; private full!: WebGLVertexArrayObject;
  private groundTex: WebGLTexture | null = null; private heightTex: WebGLTexture | null = null; private atlasTex!: WebGLTexture;
  private blobData = new Float32Array(0);
  private size = 2400; private sea = 0.36;
  private w = 1; private h = 1; private dpr = 1; private cam: Camera = { x: 0, y: 0, zoom: 1, pitch: 0, yaw: 0 };
  private quality: Quality;
  private kept: { t?: Terrain; g?: ImageData; d?: Decor[]; i?: Items } = {};
  lost = false;

  constructor(canvas: HTMLCanvasElement, quality: Quality) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "low-power" });
    if (!gl) throw new Error("WebGL2 is not available in this browser.");
    this.gl = gl;
    this.canvas = canvas;
    this.quality = quality;
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener("webglcontextrestored", () => { // rebuild everything from what the CPU still holds
      this.lost = false; this.groundTex = this.heightTex = null; this.setup();
      if (this.kept.t) this.setTerrain(this.kept.t, this.kept.g!, this.kept.d!);
      if (this.kept.i) this.setItems(this.kept.i);
    });
    this.setup();
  }

  private setup() {
    const gl = this.gl;
    this.quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.full = gl.createVertexArray()!;
    gl.bindVertexArray(this.full);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.decor = new Batch(gl, this.quad, [4, 4]);
    this.items = new Batch(gl, this.quad, [4, 4]);
    this.hazards = new Batch(gl, this.quad, [4, 1]);
    this.blobs = new Batch(gl, this.quad, [4, 4, 4, 4, 4, 2]);
    this.atlasTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, paintAtlas());
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // premultiplied everywhere
    this.compile();
  }

  private compile() {
    const gl = this.gl, detail = this.quality === "low" ? 0 : this.quality === "medium" ? 1 : 2, D = `#define DETAIL ${detail}\n`;
    this.ground = program(gl, D + HEAD + `layout(location=0) in vec2 q; out vec2 w; uniform float uSize;
      void main() { w = uCam + q / uScale; gl_Position = vec4(q, 0.0, 1.0); }`,
      D + `in vec2 w; out vec4 o; uniform sampler2D uGround, uHeight; uniform float uSize, uSea, uTime, uDay, uStorm, uZoom;` + LIGHT + NOISE + `
      void main() {
        vec2 uv = w / uSize, c = clamp(uv, 0.0, 1.0);
        float off = length((uv - c) * uSize);
        vec4 g = texture(uGround, c);
        float h = texture(uHeight, c).r - uSea - off * 0.0009;
        float flow = smoothstep(0.35, 0.65, g.a); h = min(h, mix(max(h, 0.0), -0.035, flow)); // rivers are drawn as water, whatever the height of their bed
        vec3 land = g.rgb;
        #if DETAIL > 0
          float near = smoothstep(0.5, 1.6, uZoom);
          land *= 1.0 + near * (0.10 * (vn(ro(w) * 0.23) - 0.5) + 0.08 * (vn(ro(ro(w)) * 0.61) - 0.5) + 0.05 * (vn(ro(w) * 1.7) - 0.5));
        #endif
        // water: colour by depth, slow swell, foam that breathes along the shore
        float depth = clamp(-h * 5.0, 0.0, 1.0);
        vec3 shallow = vec3(0.36, 0.76, 0.74), deep = vec3(0.07, 0.30, 0.42);
        vec3 water = mix(shallow, deep, smoothstep(0.0, 0.85, depth));
        water = mix(water, land * vec3(0.72, 1.0, 0.98), 0.55 * (1.0 - smoothstep(0.0, 0.3, depth)));
        #if DETAIL > 0
          float sw = vn(ro(w) * 0.035 + vec2(uTime * 0.12, uTime * 0.07)) + 0.5 * vn(ro(ro(w)) * 0.09 - vec2(uTime * 0.16, 0.0));
          water += 0.05 * (sw - 0.75);
          float gl = vn(ro(w) * 0.16 + vec2(uTime * 0.4, -uTime * 0.25)) * vn(ro(ro(w)) * 0.21 - vec2(uTime * 0.3, uTime * 0.2));
          water += vec3(0.32) * smoothstep(0.52, 0.72, gl) * smoothstep(0.35, 1.2, uZoom) * uDay;
        #else
          float sw = 0.75 + 0.2 * sin(w.x * 0.03 + uTime * 0.5) * sin(w.y * 0.027 - uTime * 0.4);
        #endif
        float foam = smoothstep(0.016, 0.004, abs(h + 0.010 + 0.007 * sin(uTime * 0.7 + sw * 5.0)));
        water = mix(water, vec3(0.93, 0.98, 0.96), foam * 0.55);
        vec3 col = mix(land, water, smoothstep(0.003, -0.003, h));
        #if DETAIL > 0
          col += vec3(0.10, 0.13, 0.12) * flow * smoothstep(0.6, 0.95, vn(ro(w) * 0.2 + vec2(uTime * 0.7, uTime * 0.5)));
        #endif
        #if DETAIL > 1
          float cloud = smoothstep(0.56, 0.86, vn(w * 0.0022 + uTime * 0.012) * 0.65 + vn(w * 0.006 + uTime * 0.02) * 0.35);
          col *= 1.0 - 0.17 * cloud * uDay;
        #endif
        o = vec4(lit(col, uDay, uStorm), 1.0);
      }`);
    this.sprite = program(gl, D + HEAD + `layout(location=0) in vec2 q; layout(location=1) in vec4 a; layout(location=2) in vec4 b; // x y size turn | cell shade sway lift
      uniform float uZoom; out vec2 t; out float shade; out vec2 s; flat out float cell;
      void main() {
        float sz = a.z; float turn = a.w;
        #if DETAIL > 0
          turn += b.z * 0.07 * sin(uTime * 1.3 + a.x * 0.03 + a.y * 0.02) * (1.0 + 2.0 * uStorm);
        #endif
        mat2 m = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
        vec2 w = a.xy + m * (q * sz * 1.3); // 1.3: room for the shadow
        t = q * 1.3 * 0.485 + 0.5; s = transpose(m) * vec2(-0.13, -0.15) * b.w; shade = b.y; cell = b.x;
        gl_Position = place(w);
      }`,
      D + `in vec2 t; in float shade; in vec2 s; flat in float cell; out vec4 o; uniform sampler2D uAtlas; uniform float uDay, uStorm;` + LIGHT + `
      void main() {
        vec2 org = vec2(mod(cell, ${GRID}.0), floor(cell / ${GRID}.0)), st = t + s; // t: position within the sprite's own cell
        #define AT(p) (textureGrad(uAtlas, (org + clamp(p, 0.012, 0.988)) / ${GRID}.0, dx, dy) * step(abs(p.x - 0.5), 0.5) * step(abs(p.y - 0.5), 0.5))
        vec2 dx = dFdx(t) / ${GRID}.0, dy = dFdy(t) / ${GRID}.0;
        vec4 c = AT(t);
        float sh = AT(st).a * 0.26 * uDay; // a flat shadow thrown to the lower right, from the same sprite
        vec3 col = lit(c.rgb * shade, uDay, uStorm);
        if (cell > ${FOOD_CELL - 0.5} && cell < ${FOOD_CELL + 0.5}) col = mix(col, c.rgb * 0.9, 0.55 * (1.0 - uDay)); // food glows faintly at night
        o = vec4(col * c.a / max(c.a, 0.001) * step(0.001, c.a), c.a) ;
        o = vec4(o.rgb, c.a + sh * (1.0 - c.a));
      }`);
    this.blob = program(gl, D + HEAD + BLOB_GLSL + `
      layout(location=0) in vec2 q; layout(location=1) in vec4 a; layout(location=2) in vec4 b; layout(location=3) in vec4 lookA; layout(location=4) in vec4 lookB; layout(location=5) in vec4 lookC; layout(location=6) in vec2 misc;
      // a: x y heading radius | b: speed turn energy pain | lookC: pattern scale rank rest | misc: seed call
      out vec2 p; flat out vec4 vA; flat out vec4 vB; flat out vec4 vC; flat out vec4 vb; flat out vec2 vm; flat out vec2 stretch; flat out float px;
      void main() {
        float fast = clamp(b.x / 90.0, 0.0, 1.0);
        float sq = 1.0 + 0.16 * fast + 0.05 * fast * sin(uTime * 9.0 + misc.x * 40.0);
        float el = 1.0 + 0.55 * lookA.y;
        stretch = vec2(sqrt(el) * sq, 1.0 / (sqrt(el) * sq));
        float reach = 2.15 + 0.9 * max(lookA.w, lookB.x) + 1.2 * misc.y;
        p = q * reach; vA = lookA; vB = lookB; vC = lookC; vb = b; vm = misc;
        float c = cos(a.z), s = sin(a.z);
        px = 1.0 / (a.w * uScale.x) ; 
        gl_Position = place(a.xy + mat2(c, s, -s, c) * (p * a.w));
      }`,
      D + BLOB_GLSL + LIGHT + `
      in vec2 p; flat in vec4 vA; flat in vec4 vB; flat in vec4 vC; flat in vec4 vb; flat in vec2 vm; flat in vec2 stretch; flat in float px; out vec4 o;
      uniform float uTime, uDay, uStorm, uHalf;
      float seg(vec2 q, vec2 a, vec2 b) { vec2 d = b - a; return length(q - a - d * clamp(dot(q - a, d) / dot(d, d), 0.0, 1.0)); }
      void main() {
        float aa = px * uHalf * 1.6; // one screen pixel, in body radii
        vec3 base = skin(vB.z, vB.w), dark = base * 0.52, pale = mix(base, vec3(1.0, 0.98, 0.92), 0.55);
        vec3 col = vec3(0.0); float al = 0.0;
        #define OVER(c, k) { float kk = clamp(k, 0.0, 1.0); col = mix(col, (c), kk); al = al + kk * (1.0 - al); }
        vec2 b = p / stretch; b.y += 0.16 * vb.y * b.x * abs(b.x) * 0.5; // the body bends into its turn
        float d = length(b), a = atan(b.y, b.x);
        float rim = outline(a, vA, vm.x, uTime, 0.35 + clamp(vb.x / 60.0, 0.0, 1.0));
        #if DETAIL > 0
        // a soft shadow on the ground
        vec2 sp = (p - vec2(0.16, 0.0)) / stretch; float sh = smoothstep(1.28, 0.75, length(sp - vec2(-0.05, -0.12)) / rim) * 0.30 * (0.35 + 0.65 * uDay);
        OVER(vec3(0.05, 0.10, 0.12), sh)
        #endif
        // tail: beats faster the faster it swims
        if (vA.w > 0.22) {
          float L = 0.5 + 1.5 * vA.w, x = -(p.x + stretch.x * 0.8), k = clamp(x / L, 0.0, 1.0);
          float y = p.y - 0.30 * k * sin(k * 7.0 - uTime * (3.0 + vb.x * 0.10) + vm.x * 30.0);
          float th = mix(0.17, 0.03, k);
          OVER(mix(dark, base, 0.35 + 0.5 * k), smoothstep(aa, -aa, abs(y) - th) * step(0.0, x) * smoothstep(L + aa, L, x))
        }
        // feelers: two, with bright tips
        if (vB.x > 0.22) {
          float L = 0.55 + 1.2 * vB.x, sway = 0.12 * sin(uTime * 2.2 + vm.x * 50.0);
          for (float s = -1.0; s < 2.0; s += 2.0) {
            vec2 r0 = vec2(0.72 * stretch.x, 0.34 * s * stretch.y), r1 = r0 + vec2(L * 0.62, s * (0.22 * L + sway * s)), r2 = r1 + vec2(L * 0.30, s * 0.30 * L);
            OVER(dark, smoothstep(aa, -aa, min(seg(p, r0, r1), seg(p, r1, r2)) - 0.045))
            OVER(pale, smoothstep(aa, -aa, length(p - r2) - 0.10))
          }
        }
        // spines ring the body
        if (vB.y > 0.2) {
          float n = 11.0 + floor(vB.y * 8.0), saw = abs(fract(a / 6.28318 * n) - 0.5) * 2.0;
          float tip = rim + (0.06 + 0.42 * vB.y) * smoothstep(0.35, 1.0, saw) ;
          OVER(mix(dark, vec3(0.98, 0.93, 0.82), smoothstep(rim, rim + 0.45, d)), smoothstep(aa * 1.5, -aa * 1.5, d - tip))
        }
        float body = smoothstep(aa, -aa, d - rim);
        if (body > 0.0) {
          float e = d / rim, wall = 0.07 + 0.17 * vA.x;
          float day = 0.86 + 0.14 * uDay;
          // lit from the upper left in world space regardless of heading: approximated by a radial fall-off plus gloss
          vec3 c = mix(pale, base, smoothstep(0.0, 0.75, e));
          c = mix(c, dark, 0.35 * smoothstep(0.55, 1.0, e));
          #if DETAIL > 0
          float mk = marking(b / rim, vC.xy, vm.x);
          c = mix(c, vB.w > 0.5 ? dark * 1.05 : pale * 1.05, 0.62 * mk * smoothstep(1.0 - wall, 0.72 - wall, e));
          // nucleus and drifting vacuoles, seen through the skin
          vec2 nu = b - vec2(-0.26 + 0.05 * sin(uTime + vm.x * 9.0), 0.08 * cos(uTime * 0.8 + vm.x * 17.0));
          c = mix(c, dark * 0.9, 0.55 * smoothstep(0.31, 0.24, length(nu)));
          c = mix(c, pale, 0.6 * smoothstep(0.13, 0.07, length(nu - vec2(0.05, -0.05))));
          for (float i = 0.0; i < 3.0; i++) { float t = uTime * 0.35 + i * 2.1 + vm.x * 20.0; c = mix(c, pale, 0.35 * smoothstep(0.10, 0.06, length(b - vec2(0.42 * cos(t), 0.5 * sin(t * 1.2 + i))))); }
          #endif
          // membrane: a clear, lighter wall whose thickness is inherited
          float ring = smoothstep(1.0 - wall - aa, 1.0 - wall + aa, e);
          c = mix(c, mix(base, pale, 0.45), 0.72 * ring);
          c = mix(c, dark * 0.8, smoothstep(1.0 - 0.07 - aa, 1.0, e) * 0.85);
          c = mix(c, vec3(1.0), 0.42 * smoothstep(0.3, 0.05, length((b - vec2(0.22, 0.42)) * vec2(0.8, 1.5))) );
          float grey = dot(c, vec3(0.3, 0.55, 0.15));
          c = mix(c, vec3(grey) * 0.92, 0.55 * smoothstep(0.35, 0.05, vb.z)); // starving bodies pale
          c = mix(c, vec3(0.95, 0.22, 0.20), 0.6 * vb.w);
          c = mix(lit(c, uDay, uStorm), c, 0.45); // living tissue stays readable at night
          OVER(c, body * 0.96)
        }
        // eyes look where it turns; closed at rest
        for (float s = -1.0; s < 2.0; s += 2.0) {
          vec2 ec = vec2(0.52 * stretch.x, 0.36 * s * stretch.y); float r = 0.21;
          float ed = length(p - ec);
          if (vC.w > 0.5) { OVER(dark * 0.6, smoothstep(aa, -aa, abs(p.x - ec.x + 0.5 * (p.y - ec.y) * (p.y - ec.y) * 6.0) - 0.035) * smoothstep(r + aa, r, abs(p.y - ec.y))) }
          else {
            float blink = step(0.965, fract(uTime * 0.23 + vm.x * 7.0));
            OVER(vec3(0.99, 0.99, 0.96), smoothstep(aa, -aa, ed - r) * (1.0 - blink))
            OVER(vec3(0.07, 0.09, 0.12), smoothstep(aa, -aa, length(p - ec - vec2(0.06, 0.07 * vb.y)) - 0.125) * (1.0 - blink))
            OVER(vec3(1.0), smoothstep(aa, -aa, length(p - ec - vec2(0.10, 0.05)) - 0.04) * (1.0 - blink))
          }
        }
        // rank: elites wear a thin silver ring, apexes a gold one with rays
        if (vC.z > 0.5) {
          float rr = length(p) , gold = step(1.5, vC.z);
          float ray = gold * 0.10 * smoothstep(0.7, 1.0, cos(atan(p.y, p.x) * 8.0 + uTime));
          OVER(mix(vec3(0.90, 0.95, 1.0), vec3(1.0, 0.80, 0.28), gold), smoothstep(0.045 + aa, 0.045 - aa, abs(rr - 1.62) - ray) * 0.9)
        }
        // calls spread as rings
        if (vm.y > 0.05) { float rr = length(p), w = fract(uTime * 0.9 + vm.x); OVER(vec3(1.0, 0.97, 0.86), smoothstep(0.05, 0.0, abs(rr - 1.2 - 2.0 * w)) * (1.0 - w) * 0.6 * vm.y) }
        o = vec4(col, al);
      }`);
    this.haze = program(gl, HEAD + `layout(location=0) in vec2 q; layout(location=1) in vec4 a; layout(location=2) in float f; out vec2 p; flat out float kind; flat out float fade; out vec2 w; void main() { p = q * 1.25; kind = a.w; fade = f; w = a.xy + p * a.z; gl_Position = place(w); }`,
      `in vec2 p; in vec2 w; flat in float kind; flat in float fade; out vec4 o; uniform float uTime;` + NOISE + `
      void main() {
        float d = length(p), n = vn(w * 0.07 + vec2(0.0, uTime * 1.6)) * 0.6 + vn(w * 0.15 - vec2(uTime * 0.8, 0.0)) * 0.4;
        float edge = smoothstep(1.05, 0.55, d + (n - 0.5) * 0.7); vec3 c; float k;
        if (kind < 0.5) { float h = edge * (0.45 + n); c = mix(vec3(0.62, 0.10, 0.04), mix(vec3(1.0, 0.45, 0.10), vec3(1.0, 0.90, 0.45), smoothstep(0.7, 1.05, h)), smoothstep(0.25, 0.7, h)); k = smoothstep(0.18, 0.5, h) * 0.86; }
        else if (kind < 1.5) { c = mix(vec3(0.18, 0.46, 0.60), vec3(0.75, 0.93, 0.95), smoothstep(0.62, 0.8, vn(w * 0.11 + uTime * 0.9))); k = edge * 0.72; }
        else { float a = atan(p.y, p.x) + d * 4.0 - uTime * 3.0; c = vec3(0.62, 0.68, 0.76) + 0.2 * sin(a * 3.0); k = edge * (0.38 + 0.25 * sin(a * 3.0)); }
        o = vec4(c, 1.0) * k * fade;
      }`);
    this.rain = program(gl, `layout(location=0) in vec2 q; out vec2 p; void main() { p = q; gl_Position = vec4(q, 0.0, 1.0); }`,
      `in vec2 p; out vec4 o; uniform float uTime, uRain, uAspect, uSnow;` + NOISE + `
      void main() {
        float k = 0.0;
        for (float i = 0.0; i < 2.0; i++) {
          vec2 g = vec2(p.x * uAspect + p.y * 0.16, p.y) * mix(vec2(26.0, 3.2), vec2(16.0), uSnow) * (1.0 + i * 0.6);
          g.y += uTime * mix(7.5, 1.6, uSnow) * (1.0 + i * 0.3);
          vec2 c = floor(g), f = fract(g) - 0.5; float r = h21(c + i * 17.0);
          k += step(1.0 - 0.34 * uRain, r) * mix(smoothstep(0.06, 0.0, abs(f.x)) * smoothstep(0.5, 0.0, abs(f.y)), smoothstep(0.16, 0.05, length(f)), uSnow) * (0.5 - 0.16 * i);
        }
        o = vec4(vec3(0.86, 0.93, 1.0), 1.0) * k * 0.55;
      }`);
  }

  setQuality(q: Quality) { if (q === this.quality) return; this.quality = q; if (!this.lost) this.compile(); }
  resize(w: number, h: number, dpr: number) {
    this.w = w; this.h = h; this.dpr = dpr;
    const cw = Math.max(1, Math.round(w * dpr)), ch = Math.max(1, Math.round(h * dpr));
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
  }

  setTerrain(t: Terrain, ground: ImageData, decor: Decor[]) {
    const gl = this.gl;
    this.kept = { ...this.kept, t, g: ground, d: decor };
    if (this.lost) return;
    this.size = t.size; this.sea = t.sea;
    if (this.groundTex) gl.deleteTexture(this.groundTex);
    this.groundTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.groundTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, ground);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (this.heightTex) gl.deleteTexture(this.heightTex);
    this.heightTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, TILES, TILES, 0, gl.RED, gl.FLOAT, t.height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    const data = new Float32Array(decor.length * 8);
    decor.forEach((d, i) => data.set([d.x, d.y, d.size * (d.size > 13 && d.kind < 5 ? 0.98 : 1.25), d.turn, d.kind, d.shade, d.kind === 6 || d.kind === 7 ? 0 : 1, d.size > 12 ? 1 : 0.4], i * 8));
    this.decor.upload(data, decor.length, false);
  }

  setItems(items: Items) {
    this.kept.i = items;
    if (this.lost) return;
    const n = items.count, src = items.data, d = new Float32Array(n * 8);
    for (let i = 0; i < n; i++) {
      const o = i * ITEM, x = src[o], y = src[o + 1], full = src[o + 3], meat = src[o + 4] === 2;
      d.set([x, y, meat ? 7 + 8 * full : 4 + 8 * full, (x * 7 + y * 3) % 6.28, meat ? MEAT_CELL : FOOD_CELL, 1, meat ? 0 : 1, 0.5], i * 8);
    }
    this.items.upload(d, n);
  }

  project(x: number, y: number): [number, number] { return [(x - this.cam.x) * this.cam.zoom + this.w / 2, (y - this.cam.y) * this.cam.zoom + this.h / 2]; }
  unproject(px: number, py: number): [number, number] { return [(px - this.w / 2) / this.cam.zoom + this.cam.x, (py - this.h / 2) / this.cam.zoom + this.cam.y]; }

  draw(scene: Scene, cam: Camera, now: number) {
    const gl = this.gl, f = scene.current;
    this.cam = { ...cam };
    if (this.lost || !this.groundTex) return;
    const time = (now / 1000) % 3600, day = f?.daylight ?? 1, storm = f?.weather === "storm" ? 1 : (f?.intensity ?? 0) * 0.5;
    const sx = (2 * cam.zoom) / this.w, sy = (-2 * cam.zoom) / this.h;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const use = (s: ReturnType<typeof program>) => {
      gl.useProgram(s.p);
      gl.uniform2f(s.u("uCam"), cam.x, cam.y); gl.uniform2f(s.u("uScale"), sx, sy); gl.uniform1f(s.u("uTime"), time);
      gl.uniform1f(s.u("uDay"), day); gl.uniform1f(s.u("uStorm"), storm); gl.uniform1f(s.u("uZoom"), cam.zoom);
    };
    use(this.ground);
    gl.uniform1f(this.ground.u("uSize"), this.size); gl.uniform1f(this.ground.u("uSea"), this.sea);
    gl.uniform1i(this.ground.u("uGround"), 0); gl.uniform1i(this.ground.u("uHeight"), 1);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.groundTex);
    gl.bindVertexArray(this.full);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    use(this.sprite);
    gl.uniform1i(this.sprite.u("uAtlas"), 0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    this.items.draw();
    this.decor.draw();

    // organisms on screen only
    const hw = this.w / 2 / cam.zoom + 60, hh = this.h / 2 / cam.zoom + 60, rows = scene.rows, looks = scene.looks;
    if (this.blobData.length < scene.count * 22) this.blobData = new Float32Array(scene.count * 33);
    const d = this.blobData;
    let n = 0;
    for (let i = 0; i < scene.count; i++) {
      const o = i * ROW, x = rows[o + R.x], y = rows[o + R.y];
      if (Math.abs(x - cam.x) > hw || Math.abs(y - cam.y) > hh) continue;
      const q = n++ * 22, l = i * LOOK, flags = rows[o + R.flags];
      d[q] = x; d[q + 1] = y; d[q + 2] = rows[o + R.heading]; d[q + 3] = Math.max(rows[o + R.radius] * scene.born[i], 4.6 / cam.zoom); // never smaller than a visible speck
      d[q + 4] = rows[o + R.speed]; d[q + 5] = rows[o + R.turn]; d[q + 6] = rows[o + R.energy]; d[q + 7] = rows[o + R.pain];
      for (let k = 0; k < 8; k++) d[q + 8 + k] = looks[l + k] / 255;
      d[q + 16] = looks[l + 8] / 255; d[q + 17] = looks[l + 9] / 255; d[q + 18] = (flags >> 1) & 3; d[q + 19] = (flags >> 13) & 1;
      d[q + 20] = ((rows[o] * 0.61803) % 1); d[q + 21] = Math.max(rows[o + R.callA], rows[o + R.callB]);
    }
    this.blobs.upload(d, n);
    use(this.blob);
    gl.uniform1f(this.blob.u("uHalf"), (2 / this.canvas.width));
    this.blobs.draw();

    if (f?.hazards.length) {
      this.hazards.upload(new Float32Array(f.hazards.flatMap((h) => [h.x, h.y, h.radius, h.type, h.fade])), f.hazards.length);
      use(this.haze);
      this.hazards.draw();
    }
    if (f && f.weather !== "clear" && this.quality !== "low") {
      gl.useProgram(this.rain.p);
      gl.uniform1f(this.rain.u("uTime"), time); gl.uniform1f(this.rain.u("uRain"), f.weather === "storm" ? 1 : f.intensity * 0.7); gl.uniform1f(this.rain.u("uAspect"), this.w / this.h);
      gl.uniform1f(this.rain.u("uSnow"), this.kept.t?.spec.climate === "glacial" ? 1 : 0);
      gl.bindVertexArray(this.full);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    void this.dpr;
  }

  /** Blocks until the GPU has finished: only for measuring. */
  finish() { this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, new Uint8Array(4)); }
  dispose() { this.gl.getExtension("WEBGL_lose_context")?.loseContext(); }
}
