import { ATMOSPHERE, LIGHTING, PRECISION, TURF, VERT_COMMON } from './common';

const FRAG = PRECISION + 'uniform vec3 cameraPosition;\n' + ATMOSPHERE + LIGHTING + 'out vec4 o;\n';

export const ARCH_VERT = VERT_COMMON + /* glsl */ `
in vec3 position;
in vec4 normal;
in vec2 uv;
in vec2 aux;
in vec4 color;
in vec4 mat;
out vec3 vW;
out vec3 vN;
out vec2 vUv;
out vec2 vAux;
out vec4 vC;
flat out ivec4 vM;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = mat3(modelMatrix) * normal.xyz;
  vUv = uv;
  vAux = aux;
  vC = color;
  vM = ivec4(mat + 0.5);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const ARCH_FRAG = FRAG + /* glsl */ `
uniform sampler2DArray uTexA;
uniform sampler2DArray uTexB;
uniform vec3 uPane; // colour of daylight behind interior windows
in vec3 vW;
in vec3 vN;
in vec2 vUv;
in vec2 vAux;
in vec4 vC;
flat in ivec4 vM;

const float TILE[16] = float[16](4.0, 4.0, 6.0, 5.0, 4.0, 1.2, 3.0, 3.0, 2.4, 5.0, 2.4, 5.0, 4.0, 5.0, 9.0, 2.0);

void main() {
  vec3 ng = normalize(vN);
  vec3 toCam = cameraPosition - vW;
  float dist = length(toCam);
  vec3 v = toCam / dist;
  float room = float(vM.w);
  float emi = float(vM.y) / 255.0;
  float gloss = float(vM.z) / 255.0;
  int layer = vM.x;
  vec3 n = ng;
  vec3 alb;
  float rough, ao = 1.0;
  vec3 tint = vC.rgb;

  if (layer == 22) {
    // Window or roof light seen from inside: bright, frosted, slightly uneven.
    float g = 0.82 + 0.3 * texture(uNoise, vW.xy * 0.05 + vW.zz * 0.03).r;
    vec3 c = uPane * g;
    o = vec4(applyFog(c, vW), 1.0);
    return;
  }
  if (layer == 21) {
    vec3 c = shade(tint, n, ng, v, vW, 1.0 - gloss, 1.0, vC.a, room, 0.03);
    // Lamps follow the time of day unless they are fully bright.
    float on = room > 0.5 || emi > 0.55 ? 1.0 : uNight;
    c += tint * emi * 3.4 * on;
    o = vec4(room > 254.5 ? c : applyFog(c, vW), 1.0);
    return;
  }
  if (layer == 20) {
    // Glass: a dim room behind it, a curtain perhaps, and the sky in front.
    float r1 = vC.r, r2 = vC.g;
    vec2 p = vUv;
    vec3 inside = mix(vec3(0.018, 0.02, 0.022), vec3(0.05, 0.047, 0.042), r2) * (0.4 + 0.6 * p.y);
    float curtain = step(0.5, r1) * (step(p.x, r2 * 0.62) + step(0.86, p.x) * step(0.7, r1));
    curtain = min(curtain, 1.0);
    vec3 cloth = mix(vec3(0.42, 0.38, 0.32), vec3(0.3, 0.13, 0.1), step(0.9, r1)) * (0.75 + 0.25 * sin(p.x * 70.0));
    vec3 nn = normalize(n + (vec3(r1, r2, fract(r1 * 7.0)) - 0.5) * 0.018);
    float nv = max(dot(nn, v), 0.0);
    float fr = 0.055 + 0.945 * pow(1.0 - nv, 5.0);
    vec3 c = mix(inside, cloth * ambient(n) * 0.35, curtain * 0.8);
    // At dusk some windows are lit. By day, very few.
    float lit = smoothstep(0.0, 0.03, emi - mix(0.988, 0.6, uNight));
    vec3 lamp = mix(vec3(1.0, 0.62, 0.3), vec3(1.0, 0.8, 0.55), r2) * (0.55 + 0.75 * p.y) * (1.0 - curtain * 0.45);
    c += lamp * lit * (0.5 + 0.9 * uNight);
    if (uIndoor < 0.5) {
      float sh = nv > 0.0 && dot(nn, uSunDir) > 0.0 ? sunShadow(vW, ng) : 0.0;
      c += uSunCol * sh * (max(dot(nn, uSunDir), 0.0) * curtain * cloth * 0.4 + ggx(max(dot(nn, normalize(uSunDir + v)), 0.0), 0.07) * 0.012);
    }
    c += envReflection(reflect(-v, nn), room) * fr * 0.9;
    o = vec4(applyFog(c, vW), 1.0);
    return;
  }

  vec2 uvw = vUv / TILE[layer];
  vec4 ta = texture(uTexA, vec3(uvw, float(layer)));
  vec4 tb = texture(uTexB, vec3(uvw, float(layer)));
  alb = ta.rgb * ta.rgb * tint;
  rough = clamp(tb.z * (1.15 - gloss * 0.95), 0.05, 1.0);
#ifdef NORMAL_MAP
  if (dist < 70.0) {
    // Tangent frame from screen derivatives.
    vec3 dp1 = dFdx(vW), dp2 = dFdy(vW);
    vec2 du1 = dFdx(uvw), du2 = dFdy(uvw);
    vec3 c2 = cross(dp2, ng), c1 = cross(ng, dp1);
    vec3 T = c2 * du1.x + c1 * du2.x, B = c2 * du1.y + c1 * du2.y;
    float im = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-20);
    vec2 nm = (tb.xy * 2.0 - 1.0) * (1.0 - smoothstep(35.0, 70.0, dist)) * 1.35;
    n = normalize(ng + (T * nm.x + B * nm.y) * im);
  }
#endif

  float vertical = 1.0 - abs(ng.y);
  if (room < 0.5) {
    // Rain has run down these walls for a long time.
    vec2 sw = vec2(vUv.x * 0.21 + 0.13 * float(vM.z), vUv.y * 0.017);
    float streak = texture(uNoise, sw).g;
    float blot = texture(uNoise, vUv * 0.021 + 0.37).r;
    alb *= mix(1.0, 0.62 + 0.62 * streak, vertical * 0.75) * (0.78 + 0.44 * blot);
    alb = mix(alb, alb * vec3(0.78, 0.86, 0.7), smoothstep(0.55, 0.8, blot) * 0.6 * (1.0 - vertical * 0.5));
    // Tide line near the water.
    float tide = 1.0 - smoothstep(0.02, 0.75 + streak * 0.5, vW.y);
    alb *= mix(vec3(1.0), vec3(0.42, 0.47, 0.36), tide);
    rough = mix(rough, 0.35, tide * 0.7);
  }
  float up = max(ng.y, 0.0);
  ao = 1.0 - 0.5 * exp(-max(vAux.x, 0.0) * 1.15) * (1.0 - up);
  if (room > 0.5) ao *= 1.0 - 0.42 * exp(-max(vAux.y, 0.0) * 1.3) * (1.0 - max(-ng.y, 0.0));
  ao *= 0.72 + 0.28 * ta.a;

  float f0 = layer == 7 ? 0.16 : 0.04;
  vec3 c = shade(alb, n, ng, v, vW, rough, ao, vC.a, room, f0);
  o = vec4(room > 254.5 ? c : applyFog(c, vW), 1.0);
}
`;

export const DEPTH_VERT = PRECISION + /* glsl */ `
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
in vec3 position;
void main() { gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }
`;
export const DEPTH_FRAG = PRECISION + 'out vec4 o; void main() { o = vec4(1.0); }';

export const TERRAIN_VERT = VERT_COMMON + /* glsl */ `
in vec3 position;
in vec4 normal;
in vec4 ta;
in vec4 tb;
out vec3 vW;
out vec3 vN;
out vec2 vL;
out vec4 vA;
out vec4 vB;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normal.xyz;
  vL = position.xz;
  vA = ta;
  vB = tb;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

export const TERRAIN_FRAG = FRAG + TURF + /* glsl */ `
uniform sampler2DArray uTexA;
uniform sampler2DArray uTexB;
in vec3 vW;
in vec3 vN;
in vec2 vL;
in vec4 vA; // gardens, architecture, flooded, city
in vec4 vB; // grass, path, litter, shade
#ifdef FAR
uniform sampler2D uLoaded; // which chunks are present
uniform vec4 uLoadedInfo;  // origin of the mask in render space, 1 / size, chunk size
#endif

vec3 tex(vec2 p, float layer) { vec3 c = texture(uTexA, vec3(p, layer)).rgb; return c * c; }

void main() {
#ifdef FAR
  vec2 m = (vW.xz - uLoadedInfo.xy) * uLoadedInfo.z;
  if (m.x > 0.0 && m.y > 0.0 && m.x < 1.0 && m.y < 1.0 && texture(uLoaded, m).r > 0.5) discard;
#endif
  vec3 ng = normalize(vN);
  vec3 toCam = cameraPosition - vW;
  float dist = length(toCam);
  vec3 v = toCam / dist;
  vec2 P = vW.xz + uOriginMod;
  float wg = vA.x, wm = vA.y, wf = vA.z, wc = vA.w, wo = max(0.0, 1.0 - wg - wm - wf - wc);
  float big = texture(uNoise, P / 256.0).r;
  float mid = texture(uNoise, P / 64.0).g;

  // Turf colour per region: deep green gardens, straw-coloured fields, sage between the concrete.
  vec3 turf = turfColor(wg, wm, wf, wc, wo, big, mid);
  vec3 g = tex(P / 5.0, 11.0);
#ifndef FAR
  g = mix(g, tex(P / 13.7 + 0.31, 11.0), 0.45);
#endif
  vec3 alb = turf * (0.28 + g * 1.3);

  // Bare ground shows where grass does not grow.
  vec3 soil = tex(P / 4.0, 12.0);
  vec3 bare = wm * vec3(0.36, 0.33, 0.28) + wg * vec3(0.33, 0.25, 0.17) + wo * vec3(0.35, 0.27, 0.165) + wf * vec3(0.2, 0.19, 0.15) + wc * vec3(0.38, 0.35, 0.3);
  vec3 ground = bare * (0.45 + soil * 1.1);
  float cover = smoothstep(0.08, 0.5, vB.x + (g.g - 0.35) * 0.35);
  alb = mix(ground, alb, cover);
  float path = smoothstep(0.35, 0.75, vB.y + (mid - 0.5) * 0.4) * (1.0 - wg * 0.75);
  alb = mix(alb, vec3(0.47, 0.39, 0.28) * (0.5 + soil), path * 0.85);

  // Fallen leaves gather under red trees.
  float leaf = smoothstep(0.35, 0.8, vB.z * 0.9 + (texture(uNoise, P / 9.0).b - 0.5) * 1.1 * step(0.02, vB.z));
  alb = mix(alb, mix(vec3(0.4, 0.05, 0.025), vec3(0.62, 0.16, 0.05), mid) * (0.35 + soil * 1.4), leaf * 0.85);

  float rough = 0.95, f0 = 0.02;
  float slope = 1.0 - ng.y;
  float rk = smoothstep(0.12, 0.3, slope + (mid - 0.5) * 0.08);
  if (rk > 0.01) {
    vec3 a = abs(ng);
    vec3 r = a.x > a.z ? tex(vW.zy / 9.0, 14.0) : tex(vW.xy / 9.0, 14.0);
    r = mix(r, tex(P / 9.0, 14.0), a.y * a.y);
    alb = mix(alb, r * mix(vec3(0.62, 0.58, 0.52), vec3(0.56, 0.5, 0.4), wo), rk);
  }

#ifndef FAR
  // Streets run along chunk borders wherever the ground is fully urban.
  if (wc > 0.9) {
    vec2 q = min(vL, 64.0 - vL);
    float d = min(q.x, q.y), along = q.x < q.y ? vL.y : vL.x, e = max(q.x, q.y);
    float road = 1.0 - smoothstep(5.36, 5.42, d);
    if (road > 0.0) {
      vec3 as = tex(P / 5.0, 13.0) * vec3(0.4, 0.4, 0.42);
      as *= 0.75 + 0.5 * big;
      float wear = smoothstep(0.25, 0.6, texture(uNoise, P / 23.0).b);
      float line = (1.0 - smoothstep(0.055, 0.075, d)) * step(fract(along / 6.0), 0.5) * step(9.0, e);
      line = max(line, step(6.2, e) * step(e, 8.6) * step(fract(d * 0.9 + 0.2), 0.5) * step(0.4, d) * step(d, 5.0));
      as = mix(as, vec3(0.6, 0.58, 0.52), line * wear * 0.75);
      as *= 1.0 - 0.35 * smoothstep(4.4, 5.3, d);
      alb = mix(alb, as, road);
      // The odd puddle.
      float wet = smoothstep(0.66, 0.74, texture(uNoise, P / 41.0 + 0.2).g) * road;
      alb *= 1.0 - 0.45 * wet;
      rough = mix(mix(0.95, 0.8, road), 0.06, wet);
      f0 = mix(f0, 0.05, wet);
    }
  }
#endif

  // Wet margin along any water.
  float wetEdge = 1.0 - smoothstep(-0.02, 0.28, vW.y);
  alb *= mix(vec3(1.0), vec3(0.45, 0.46, 0.42), wetEdge);
  rough = mix(rough, 0.45, wetEdge);

  vec3 n = ng;
#ifdef NORMAL_MAP
#ifndef FAR
  if (dist < 45.0) {
    vec2 nm = (texture(uTexB, vec3(P / 5.0, 11.0)).xy * 2.0 - 1.0) * (1.0 - smoothstep(20.0, 45.0, dist));
    n = normalize(n + vec3(nm.x, 0.0, nm.y) * 0.7);
  }
#endif
#endif
  float ao = vB.w * (1.0 - 0.25 * cover * (1.0 - g.g));
  vec3 c = shade(alb, n, ng, v, vW, rough, ao, 1.0, 0.0, f0);
  // Grass lets low sunlight through.
  c += turf * uSunCol * cover * (1.0 - rk) * pow(max(dot(-v, uSunDir), 0.0), 4.0) * 0.22 * (uIndoor < 0.5 ? 1.0 : 0.0);
  o = vec4(applyFog(c, vW), 1.0);
}
`;

/** Building masses beyond the loaded chunks. */
export const FARBOX_VERT = VERT_COMMON + /* glsl */ `
in vec3 position;
in vec3 normal;
in vec4 iA; // x, y, z, w
in vec4 iB; // h, d, tone, flooded
uniform sampler2D uLoaded;
uniform vec4 uLoadedInfo;
out vec3 vW;
out vec3 vN;
out vec3 vP;
out float vTone;
void main() {
  vec3 p = iA.xyz + position * vec3(iA.w, iB.x, iB.y);
  vec4 w = modelMatrix * vec4(p, 1.0);
  vec2 c = ((modelMatrix * vec4(iA.xyz, 1.0)).xz - uLoadedInfo.xy) * uLoadedInfo.z;
  bool hide = c.x > 0.0 && c.y > 0.0 && c.x < 1.0 && c.y < 1.0 && textureLod(uLoaded, c, 0.0).r > 0.5;
  vW = w.xyz;
  vN = normal;
  vP = position * vec3(iA.w, iB.x, iB.y);
  vTone = iB.z;
  gl_Position = hide ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * w;
}
`;
export const FARBOX_FRAG = FRAG + /* glsl */ `
in vec3 vW;
in vec3 vN;
in vec3 vP;
in float vTone;
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vW);
  vec3 alb = mix(vec3(0.42, 0.4, 0.37), vec3(0.34, 0.32, 0.29), vTone);
  vec2 q = vec2(abs(n.x) > 0.5 ? vP.z : vP.x, vP.y);
  vec2 cell = floor(vec2(q.x / 3.0, (q.y - 4.3) / 3.1));
  vec2 f = fract(vec2(q.x / 3.0, (q.y - 4.3) / 3.1));
  float win = step(0.14, f.x) * step(0.3, f.y) * step(4.3, q.y) * (1.0 - abs(n.y));
  float r = fract(sin(dot(cell + vTone * 91.0, vec2(12.98, 78.2))) * 43758.5);
  alb = mix(alb, vec3(0.05, 0.055, 0.06), win * 0.85);
  vec3 c = alb * ambient(n) + alb * uSunCol * max(dot(n, uSunDir), 0.0) * 0.9;
  c += win * step(mix(0.992, 0.62, uNight), r) * vec3(1.0, 0.66, 0.36) * (0.4 + uNight);
  o = vec4(applyFog(c, vW), 1.0);
}
`;

/** Additive shafts and floor patches in interiors. uv.y runs along the beam. */
export const BEAM_FRAG = PRECISION + /* glsl */ `
uniform vec3 uPane;
uniform sampler2D uNoise;
uniform float uTime;
uniform vec3 cameraPosition;
in vec3 vW;
in vec3 vN;
in vec2 vUv;
in vec2 vAux;
in vec4 vC;
flat in ivec4 vM;
out vec4 o;
void main() {
  float a;
  if (vC.g > 0.5) {
    a = 0.16;
  } else {
    float dust = 0.55 + 0.9 * texture(uNoise, vW.xy * 0.035 + vW.zx * 0.02 + uTime * 0.0035).g;
    vec3 v = normalize(cameraPosition - vW);
    float soft = smoothstep(0.02, 0.4, abs(dot(normalize(vN), v)));
    float near = smoothstep(0.4, 2.5, distance(cameraPosition, vW));
    a = 0.055 * vC.r * dust * soft * near * (1.0 - vUv.y * 0.85);
  }
  o = vec4(uPane * a, 1.0);
}
`;
