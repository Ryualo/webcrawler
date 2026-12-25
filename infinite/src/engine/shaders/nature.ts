import { ATMOSPHERE, GROUNDMAP, LIGHTING, PRECISION, SKY_FULL, TURF, VERT_COMMON } from './common';

const FRAG = PRECISION + 'uniform vec3 cameraPosition;\n' + ATMOSPHERE + LIGHTING + 'out vec4 o;\n';

// --- trees ---------------------------------------------------------------------------------------

const TREE_XF = /* glsl */ `
in vec3 position;
in vec3 normal;
in vec2 uv;
in float flex;
in vec4 iPos;  // xyz, yaw
in vec4 iInfo; // scale, tint, room, fade
vec3 treeWorld(vec3 p, out mat3 R) {
  float s = sin(iPos.w), c = cos(iPos.w);
  R = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
  vec3 w = R * p * iInfo.x + iPos.xyz;
  // Whole-tree sway plus flutter at the tips.
  vec2 g = (iPos.xz + uOriginMod) / 128.0 - uWind.xy * uTime * 0.045;
  float gust = textureLod(uNoise, g, 0.0).r;
  float sway = uWind.z * gust * flex * flex;
  w.xz += uWind.xy * sway * 0.55 * iInfo.x;
  w += vec3(sin(uTime * 1.9 + w.x * 1.7 + w.z), cos(uTime * 2.3 + w.z * 1.3) * 0.6, sin(uTime * 2.1 + w.y * 1.9)) * flex * uWind.z * 0.045 * (0.4 + gust);
  return w;
}
`;

export const LEAF_VERT = VERT_COMMON + TREE_XF + /* glsl */ `
out vec3 vW;
out vec3 vN;
out vec2 vUv;
out float vTint;
out float vDepthIn;
flat out float vRoom;
void main() {
  mat3 R;
  vec3 w = treeWorld(position, R);
  vW = w;
  vN = R * normal;
  vUv = uv;
  vTint = iInfo.y;
  vRoom = iInfo.z;
  vDepthIn = length(normal);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;

export const LEAF_FRAG = FRAG + /* glsl */ `
uniform sampler2D uLeaf;
uniform vec3 uLeafA;
uniform vec3 uLeafB;
in vec3 vW;
in vec3 vN;
in vec2 vUv;
in float vTint;
in float vDepthIn;
flat in float vRoom;
void main() {
  vec4 t = texture(uLeaf, vUv);
  // Counter the thinning that mipmaps cause in the distance.
  vec2 dx = dFdx(vUv * 256.0), dy = dFdy(vUv * 256.0);
  float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
  float a = t.a * (1.0 + lod * 0.28);
#ifdef A2C
  a = clamp((a - 0.45) / max(fwidth(a), 1e-3) + 0.5, 0.0, 1.0);
  if (a < 0.02) discard;
#else
  if (a < 0.45) discard;
  a = 1.0;
#endif
  vec3 v = normalize(cameraPosition - vW);
  vec3 n = normalize(vN);
  float m = clamp(vTint * 0.75 + (t.r - 0.5) * 0.9 + (t.g - 0.5) * 0.3, 0.0, 1.0);
  vec3 alb = mix(uLeafA, uLeafB, m) * (0.5 + t.r * 0.75);
  float inner = smoothstep(0.45, 1.0, vDepthIn);
  vec3 amb = ambient(n) * mix(0.35, 1.0, inner);
  vec3 c = alb * amb;
  if (uIndoor < 0.5) {
    float sh = sunShadow(vW, n);
    float nl = dot(n, uSunDir);
    c += alb * uSunCol * sh * max(nl * 0.7 + 0.3, 0.0) * mix(0.55, 1.0, inner) * 0.8;
    // Light passing through the leaves.
    float tr = pow(max(dot(-v, uSunDir), 0.0), 3.0);
    c += alb * vec3(1.25, 0.9, 0.55) * uSunCol * (0.25 + 1.5 * tr) * (0.35 + 0.65 * sh) * 0.42 * smoothstep(-0.05, 0.15, uSunDir.y);
  } else c += alb * 0.0;
  c += pointLights(vW, n, v, 0.9, alb, vRoom);
  o = vec4(applyFog(c, vW), a);
}
`;

export const BARK_VERT = VERT_COMMON + TREE_XF + /* glsl */ `
out vec3 vW;
out vec3 vN;
out vec2 vUv;
out float vH;
flat out float vRoom;
void main() {
  mat3 R;
  vec3 w = treeWorld(position, R);
  vW = w;
  vN = R * normal;
  vUv = uv;
  vH = position.y * iInfo.x;
  vRoom = iInfo.z;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}
`;
export const BARK_FRAG = FRAG + /* glsl */ `
uniform sampler2DArray uTexA;
uniform vec3 uBark;
in vec3 vW;
in vec3 vN;
in vec2 vUv;
in float vH;
flat in float vRoom;
void main() {
  vec3 t = texture(uTexA, vec3(vUv.y * 0.35, vUv.x * 0.6, 14.0)).rgb;
  vec3 alb = uBark * (0.35 + t * t * 1.5);
  vec3 n = normalize(vN), v = normalize(cameraPosition - vW);
  float ao = 1.0 - 0.45 * exp(-max(vH, 0.0) * 1.4);
  vec3 c = shade(alb, n, n, v, vW, 0.95, ao, 0.85, vRoom, 0.02);
  o = vec4(applyFog(c, vW), 1.0);
}
`;
export const TREE_DEPTH_VERT = VERT_COMMON + TREE_XF + /* glsl */ `
out vec2 vUv;
void main() { mat3 R; vUv = uv; gl_Position = projectionMatrix * viewMatrix * vec4(treeWorld(position, R), 1.0); }
`;
export const LEAF_DEPTH_FRAG = PRECISION + /* glsl */ `
uniform sampler2D uLeaf;
in vec2 vUv;
out vec4 o;
void main() { if (texture(uLeaf, vUv).a < 0.4) discard; o = vec4(1.0); }
`;

// --- grass ----------------------------------------------------------------------------------------

export const GRASS_VERT = VERT_COMMON + GROUNDMAP + TURF + /* glsl */ `
in vec3 position; // x: side, y: 0..1 up, z: blade index
in vec4 iRnd;
uniform vec3 uGrass; // tile size, centre xz in render space
out vec3 vW;
out vec3 vCol;
out vec3 vN;
out float vY;
void main() {
  float S = uGrass.x;
  vec2 r = iRnd.xy * S - uOriginMod;
  vec2 c = uGrass.yz;
  vec2 p = c + mod(r - c + S * 0.5, S) - S * 0.5;
  float ang = iRnd.z * 6.2832 + position.z * 2.1;
  p += vec2(sin(ang * 3.7), cos(ang * 2.9)) * 0.16 * position.z;
  vec4 nearest;
  vec4 g = groundInside(p) ? groundSample(p, nearest) : vec4(0.0);
  float d = distance(p, cameraPosition.xz);
  float edge = 1.0 - smoothstep(S * 0.3, S * 0.48, distance(p, c));
  float keep = step(iRnd.w, g.y) * edge;
  if (keep < 0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

  float W = floor(nearest.a + 0.5);
  float wg = floor(W / 262144.0); W -= wg * 262144.0;
  float wm = floor(W / 4096.0); W -= wm * 4096.0;
  float wf = floor(W / 64.0); W -= wf * 64.0;
  vec4 w = vec4(wg, wm, wf, W) / 63.0;
  vec2 P = p + uOriginMod;
  float big = textureLod(uNoise, P / 256.0, 0.0).r, mid = textureLod(uNoise, P / 64.0, 0.0).g;
  vec3 turf = turfColor(w.x, w.y, w.z, w.w, max(0.0, 1.0 - w.x - w.y - w.z - w.w), big, mid);

  float h = g.z * (0.55 + 0.75 * fract(iRnd.w * 37.0 + position.z * 0.37)) * (0.45 + 0.55 * smoothstep(0.0, 0.6, edge)) * (0.7 + 0.6 * mid);
  float t = position.y;
  vec2 side = vec2(cos(ang), sin(ang));
  vec2 bend = vec2(-side.y, side.x);
  float gust = textureLod(uNoise, P / 90.0 - uWind.xy * uTime * 0.07, 0.0).g;
  float lean = 0.28 + 0.35 * fract(iRnd.z * 17.0);
  vec2 off = bend * lean * t * t * h + uWind.xy * uWind.z * (gust * 1.5 - 0.35) * t * t * h * 0.85;
  float width = 0.011 + 0.0012 * d;
  vec3 wp = vec3(p.x, g.x - 0.03, p.y);
  wp.xz += side * position.x * width * (1.0 - t * 0.85) + off;
  wp.y += t * h * (1.0 - 0.18 * dot(off, off) / max(h * h, 0.01));
  vW = wp;
  vY = t;
  vN = normalize(vec3(bend.x * 0.35, 1.0, bend.y * 0.35));
  vCol = turf * mix(0.72, 1.3, t) * (0.82 + 0.36 * fract(iRnd.z * 91.0));
  // A few seed heads and small flowers.
  float f = fract(iRnd.w * 911.0);
  if (t > 0.8) vCol = f > 0.988 && w.x > 0.4 ? vec3(0.85, 0.82, 0.75) : f < 0.006 ? vec3(0.6, 0.07, 0.04) : vCol * vec3(1.15, 1.08, 0.95);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;
export const GRASS_FRAG = FRAG + /* glsl */ `
in vec3 vW;
in vec3 vCol;
in vec3 vN;
in float vY;
void main() {
  vec3 v = normalize(cameraPosition - vW);
  vec3 n = normalize(vN);
  float sh = sunShadow(vW, vec3(0.0, 1.0, 0.0));
  float tr = pow(max(dot(-v, uSunDir), 0.0), 4.0);
  vec3 c = vCol * ambient(n) * (0.75 + 0.35 * vY);
  c += vCol * uSunCol * sh * (max(dot(n, uSunDir), 0.0) * 0.8 + 0.12 + tr * 1.2 * vY);
  c += pointLights(vW, vec3(0.0, 1.0, 0.0), v, 1.0, vCol, 0.0);
  o = vec4(applyFog(c, vW), 1.0);
}
`;

// --- water ----------------------------------------------------------------------------------------

export const WATER_VERT = VERT_COMMON + /* glsl */ `
in vec3 position;
out vec3 vW;
#ifdef REFLECT
uniform mat4 uReflMat;
out vec4 vR;
#endif
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
#ifdef REFLECT
  vR = uReflMat * w;
#endif
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;
export const WATER_FRAG = FRAG + SKY_FULL + GROUNDMAP + /* glsl */ `
in vec3 vW;
#ifdef REFLECT
in vec4 vR;
uniform sampler2D uReflection;
#endif
uniform float uRipple;
vec2 slope(vec2 p) {
  const float e = 0.011;
  vec2 a = p * 0.052 + vec2(uTime * 0.0042, uTime * 0.0027), b = p * 0.127 - vec2(uTime * 0.0061, uTime * -0.0048);
  float a0 = texture(uNoise, a).g, b0 = texture(uNoise, b).b;
  vec2 s = vec2(texture(uNoise, a + vec2(e, 0.0)).g - a0, texture(uNoise, a + vec2(0.0, e)).g - a0);
  s += 0.6 * vec2(texture(uNoise, b + vec2(e, 0.0)).b - b0, texture(uNoise, b + vec2(0.0, e)).b - b0);
  return s;
}
void main() {
  vec3 toCam = cameraPosition - vW;
  float dist = length(toCam);
  vec3 v = toCam / dist;
  vec2 P = vW.xz + uOriginMod;
  float calm = 0.35 + 0.65 * smoothstep(0.35, 0.65, texture(uNoise, P / 210.0 + uTime * 0.0008).r);
  vec2 s = slope(P) * uRipple * calm / (1.0 + dist * 0.018);
  vec3 n = normalize(vec3(-s.x, 1.0, -s.y));
  float nv = max(dot(n, v), 0.0);
  float fr = 0.03 + 0.97 * pow(1.0 - nv, 4.2);

  float depth = 0.7;
  if (uIndoor > 0.5) depth = 0.6;
  else if (uGroundInfo.w > 0.0 && groundInside(vW.xz)) { vec4 q; depth = -groundSample(vW.xz, q).x; }
  float body = 1.0 - exp(-max(depth, 0.0) * mix(4.2, 2.0, nv));

  vec3 r = reflect(-v, n);
  r.y = abs(r.y);
#ifdef REFLECT
  vec2 uvr = vR.xy / vR.w + s * vec2(0.32, 0.55);
  vec3 refl = texture(uReflection, clamp(uvr, 0.002, 0.998)).rgb;
#else
  vec3 refl = uIndoor > 0.5 ? envReflection(r, 1.0) : skyFull(r);
#endif
  vec3 deep = uIndoor > 0.5 ? vec3(0.012, 0.018, 0.016) : vec3(0.028, 0.042, 0.036) * (uAmbUp * 1.1 + uSunCol * max(uSunDir.y, 0.0) * 0.35);
  vec3 c = deep * body * (1.0 - fr) + refl * fr;
  if (uIndoor < 0.5) {
    vec3 h = normalize(uSunDir + v);
    c += uSunCol * ggx(max(dot(n, h), 0.0), 0.11) * 0.012 * step(0.0, uSunDir.y);
  }
  c += pointLights(vW, n, v, 0.1, vec3(0.004), uIndoor > 0.5 ? 1.0 : 0.0);
  float a = body * (1.0 - fr) + fr;
  // Soft shoreline.
  float shore = smoothstep(0.0, 0.07, depth);
  c *= shore; a *= shore;
  vec4 f = fogAt(vW);
  o = vec4(mix(c, f.rgb * a, f.a), a);
}
`;

// --- sky ------------------------------------------------------------------------------------------

export const SKY_VERT = PRECISION + /* glsl */ `
in vec3 position;
uniform mat4 uInvVP;
out vec3 vD;
void main() {
  vec4 a = uInvVP * vec4(position.xy, 1.0, 1.0);
  vD = a.xyz / a.w;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;
export const SKY_FRAG = PRECISION + 'uniform vec3 cameraPosition;\nuniform float uDisc;\n' + ATMOSPHERE + SKY_FULL + /* glsl */ `
in vec3 vD;
out vec4 o;
void main() {
  if (uIndoor > 0.5) { o = vec4(uHorizon * 0.5, 1.0); return; }
  vec3 d = normalize(vD);
  vec3 c = skyFull(d);
  float s = dot(d, uSunDir);
  c += uDisc * uSunCol * smoothstep(0.99985, 0.99993, s) * 9.0;
  o = vec4(c, 1.0);
}
`;

// --- airborne particles ----------------------------------------------------------------------------

export const PARTICLE_VERT = VERT_COMMON + /* glsl */ `
in vec3 position;
in vec4 iRnd;
uniform vec4 uAir; // leaf amount, dust amount, box size, brightness
out vec2 vP;
out float vLeaf;
out float vA;
out vec3 vW;
void main() {
  float S = uAir.z;
  bool leaf = iRnd.w < 0.35;
  float amount = leaf ? uAir.x : uAir.y;
  if (fract(iRnd.w * 53.0) >= amount) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float sp = leaf ? 0.75 : 0.05;
  vec3 q = iRnd.xyz * S;
  q.y -= uTime * sp * (0.6 + iRnd.x * 0.8);
  q.xz += uWind.xy * uTime * (leaf ? 1.1 : 0.25) * (0.5 + iRnd.y);
  q += vec3(sin(uTime * 0.9 + iRnd.x * 40.0), sin(uTime * 0.6 + iRnd.y * 30.0) * 0.4, cos(uTime * 0.8 + iRnd.z * 50.0)) * (leaf ? 0.6 : 0.25);
  q.xz -= uOriginMod;
  vec3 c = cameraPosition;
  vec3 p = c + mod(q - c + S * 0.5, S) - S * 0.5;
  float d = distance(p, c);
  float size = leaf ? 0.036 : 0.0075 + 0.001 * d;
  float a = uTime * (1.0 + iRnd.y * 2.0) + iRnd.x * 30.0;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec2 k = position.xy;
  if (leaf) { k = mat2(cos(a), sin(a), -sin(a), cos(a)) * k; k.x *= abs(sin(a * 1.3)) * 0.9 + 0.1; }
  p += (right * k.x + up * k.y) * size;
  vP = position.xy;
  vLeaf = leaf ? 1.0 : 0.0;
  vW = p;
  vA = smoothstep(S * 0.5, S * 0.32, d) * smoothstep(leaf ? 0.9 : 0.35, leaf ? 2.4 : 1.2, d);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;
export const PARTICLE_FRAG = PRECISION + /* glsl */ `
uniform vec3 uSunCol;
uniform vec3 uAmbUp;
uniform vec4 uAir;
in vec2 vP;
in float vLeaf;
in float vA;
in vec3 vW;
out vec4 o;
void main() {
  float r = length(vP * vec2(1.0, vLeaf > 0.5 ? 1.5 : 1.0));
  if (r > 1.0) discard;
  vec3 light = uSunCol * 0.45 + uAmbUp;
  if (vLeaf > 0.5) o = vec4(vec3(0.42, 0.055, 0.025) * light * vA, vA);
  else { float a = (1.0 - r) * vA * uAir.w; o = vec4(light * a * 0.9, 0.0); }
}
`;
