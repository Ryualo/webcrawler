import { PRECISION } from './common';

export const FS_VERT = PRECISION + /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const HEAD = PRECISION + 'in vec2 vUv;\nout vec4 o;\n';

export const SSAO_FRAG = HEAD + /* glsl */ `
uniform sampler2D uDepth;
uniform vec4 uProj;  // 1/P00, 1/P11, near, far
uniform vec2 uTexel;
uniform float uP11;
float lin(float d) { float z = d * 2.0 - 1.0; return 2.0 * uProj.z * uProj.w / (uProj.w + uProj.z - z * (uProj.w - uProj.z)); }
vec3 pos(vec2 uv) { float z = lin(texture(uDepth, uv).r); return vec3((uv * 2.0 - 1.0) * uProj.xy * z, -z); }
void main() {
  float raw = texture(uDepth, vUv).r;
  if (raw >= 1.0) { o = vec4(1.0); return; }
  vec3 p = pos(vUv);
  if (-p.z > 90.0) { o = vec4(1.0); return; }
  vec3 px = pos(vUv + vec2(uTexel.x, 0.0)), mx = pos(vUv - vec2(uTexel.x, 0.0));
  vec3 py = pos(vUv + vec2(0.0, uTexel.y)), my = pos(vUv - vec2(0.0, uTexel.y));
  vec3 dx = abs(px.z - p.z) < abs(p.z - mx.z) ? px - p : p - mx;
  vec3 dy = abs(py.z - p.z) < abs(p.z - my.z) ? py - p : p - my;
  vec3 n = normalize(cross(dx, dy));
  float R = 0.75 + min(-p.z * 0.02, 1.2);
  float rs = clamp(R * uP11 / -p.z * 0.5, 0.006, 0.16);
  float ph = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2832;
  float occ = 0.0;
  float asp = uTexel.x / uTexel.y;
  for (int i = 0; i < AO_SAMPLES; i++) {
    float t = (float(i) + 0.5) / float(AO_SAMPLES);
    float a = ph + float(i) * 2.399963;
    vec2 q = vUv + vec2(cos(a) * asp, sin(a)) * rs * sqrt(t);
    vec3 d = pos(q) - p;
    float l2 = dot(d, d);
    float nd = dot(n, d) - 0.015 * -p.z * 0.2 - 0.012;
    occ += max(nd, 0.0) / (l2 + 0.04) * smoothstep(R * R * 2.2, 0.0, l2) ;
  }
  float ao = clamp(1.0 - occ * 1.5 / float(AO_SAMPLES), 0.0, 1.0);
  o = vec4(mix(ao, 1.0, smoothstep(45.0, 90.0, -p.z)), 0.0, 0.0, 1.0);
}
`;

export const AO_BLUR_FRAG = HEAD + /* glsl */ `
uniform sampler2D uSrc;
uniform sampler2D uDepth;
uniform vec2 uDir;
void main() {
  float d0 = texture(uDepth, vUv).r, s = 0.0, w = 0.0;
  for (int i = -2; i <= 2; i++) {
    vec2 q = vUv + uDir * float(i);
    float k = exp(-abs(texture(uDepth, q).r - d0) * 9000.0 * (1.0001 - d0) * 60.0) + 0.02;
    s += texture(uSrc, q).r * k; w += k;
  }
  o = vec4(s / w);
}
`;

export const BRIGHT_FRAG = HEAD + /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uTexel;
void main() {
  vec3 c = vec3(0.0); float w = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 q = vUv + (vec2(i & 1, i >> 1) * 2.0 - 1.0) * uTexel;
    vec3 s = min(texture(uSrc, q).rgb, vec3(24.0));
    float k = 1.0 / (1.0 + max(s.r, max(s.g, s.b)));
    c += s * k; w += k;
  }
  c /= w;
  float l = max(c.r, max(c.g, c.b));
  float t = max(l - 1.15, 0.0);
  o = vec4(c * (t / (t + 1.1)) + c * 0.018, 1.0);
}
`;
export const DOWN_FRAG = HEAD + /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uTexel;
void main() {
  vec3 c = texture(uSrc, vUv).rgb * 4.0;
  c += texture(uSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture(uSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb;
  c += texture(uSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture(uSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  o = vec4(c / 8.0, 1.0);
}
`;
export const UP_FRAG = HEAD + /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uGain;
void main() {
  vec3 c = texture(uSrc, vUv + uTexel * vec2(-2.0, 0.0)).rgb + texture(uSrc, vUv + uTexel * vec2(2.0, 0.0)).rgb;
  c += texture(uSrc, vUv + uTexel * vec2(0.0, -2.0)).rgb + texture(uSrc, vUv + uTexel * vec2(0.0, 2.0)).rgb;
  c += 2.0 * (texture(uSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture(uSrc, vUv + uTexel).rgb + texture(uSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb + texture(uSrc, vUv - uTexel).rgb);
  o = vec4(c / 12.0 * uGain, 1.0);
}
`;

/** Sun shafts: march from each pixel towards the sun, counting open sky. */
export const SHAFT_FRAG = HEAD + /* glsl */ `
uniform sampler2D uDepth;
uniform vec3 uSun; // screen xy, strength
uniform float uAspect;
void main() {
  vec2 d = uSun.xy - vUv;
  float dist = length(d * vec2(uAspect, 1.0));
  vec2 st = d * min(1.0, 0.85 / max(dist, 1e-3)) / 20.0;
  vec2 p = vUv + st * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float s = 0.0, w = 1.0, t = 0.0;
  for (int i = 0; i < 20; i++) {
    float sky = step(0.99999, texture(uDepth, p).r) * step(0.0, p.x) * step(p.x, 1.0) * step(p.y, 1.0);
    s += sky * w; t += w; w *= 0.93;
    p += st;
  }
  o = vec4(s / t * smoothstep(1.15, 0.0, dist) * uSun.z);
}
`;

export const FINAL_FRAG = HEAD + /* glsl */ `
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform sampler2D uBloom;
uniform sampler2D uAO;
uniform sampler2D uShaft;
uniform vec3 uShaftCol;
uniform vec4 uMix; // bloom, ao, shafts, exposure
uniform vec3 uLift;
uniform vec3 uGain;
uniform vec4 uGrade; // saturation, contrast, vignette, grain
uniform float uFade;
uniform float uTime;

vec3 tonemap(vec3 x) {
  // Filmic curve with a gentle shoulder, applied after a little crosstalk so highlights bleach.
  x = mat3(0.84, 0.08, 0.08, 0.09, 0.82, 0.09, 0.07, 0.07, 0.86) * x;
  x = max(vec3(0.0), x);
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 fetch(vec2 uv) { return texture(uSrc, uv).rgb; }
float luma(vec3 c) { c *= uMix.w; return sqrt(dot(c / (1.0 + c), vec3(0.3, 0.59, 0.11))); }

vec3 fxaa(vec2 uv) {
  vec3 m = fetch(uv);
  float lm = luma(m);
  float a = luma(fetch(uv + vec2(-1.0, -1.0) * uTexel)), b = luma(fetch(uv + vec2(1.0, -1.0) * uTexel));
  float c = luma(fetch(uv + vec2(-1.0, 1.0) * uTexel)), d = luma(fetch(uv + vec2(1.0, 1.0) * uTexel));
  float lo = min(lm, min(min(a, b), min(c, d))), hi = max(lm, max(max(a, b), max(c, d)));
  if (hi - lo < max(0.03, hi * 0.11)) return m;
  vec2 dir = vec2(-((a + b) - (c + d)), (a + c) - (b + d));
  float r = 1.0 / (min(abs(dir.x), abs(dir.y)) + max((a + b + c + d) * 0.03125, 0.0078));
  dir = clamp(dir * r, vec2(-7.0), vec2(7.0)) * uTexel;
  vec3 A = 0.5 * (fetch(uv - dir / 6.0) + fetch(uv + dir / 6.0));
  vec3 B = A * 0.5 + 0.25 * (fetch(uv - dir * 0.5) + fetch(uv + dir * 0.5));
  float lb = luma(B);
  return lb < lo || lb > hi ? A : B;
}

void main() {
#ifdef FXAA
  vec3 c = fxaa(vUv);
#else
  vec3 c = fetch(vUv);
#endif
#ifdef AO
  c *= mix(1.0, texture(uAO, vUv).r, uMix.y);
#endif
#ifdef BLOOM
  c += texture(uBloom, vUv).rgb * uMix.x;
#endif
#ifdef SHAFTS
  c += uShaftCol * texture(uShaft, vUv).r * uMix.z;
#endif
  c *= uMix.w;
  vec2 q = vUv - 0.5;
  c *= 1.0 - uGrade.z * smoothstep(0.12, 0.62, dot(q, q) * 1.35);
  c = tonemap(c);
  c = pow(c, vec3(1.0 / 2.2));
  // Grade: tinted shadows and highlights, contrast around middle grey.
  float l = dot(c, vec3(0.3, 0.59, 0.11));
  c = mix(vec3(l), c, uGrade.x);
  c = c * mix(vec3(1.0), uGain, l) + uLift * (1.0 - l) * (1.0 - l);
  c = (c - 0.5) * uGrade.y + 0.5;
  float n = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 61.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  c += n * uGrade.w * (1.0 - l * 0.6);
  o = vec4(clamp(c, 0.0, 1.0) * uFade, 1.0);
}
`;
