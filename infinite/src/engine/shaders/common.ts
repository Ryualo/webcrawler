/** GLSL shared by every lit material: atmosphere, shadows, lights. */

export const PRECISION = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2DArray;
precision highp sampler2DShadow;
`;

export const VERT_COMMON = PRECISION + /* glsl */ `
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
uniform sampler2D uNoise;
uniform vec2 uOriginMod;
uniform vec4 uWind; // dir.xz, strength, gust phase
`;

export const ATMOSPHERE = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGlow;
uniform vec4 uFog;      // density, height falloff, base height, horizon haze per metre
uniform float uIndoor;  // 1 inside an interior
uniform vec2 uOriginMod;
uniform float uTime;
uniform sampler2D uNoise;

// Sky without clouds. Fog fades into exactly this, so land and sky never show a seam.
vec3 skyBase(vec3 d) {
  float y = max(d.y, 0.0);
  float k = 1.0 - exp(-y * 4.2);
  vec3 c = mix(uHorizon, uZenith, k);
  float s = max(dot(d, uSunDir), 0.0);
  float low = exp(-y * 3.0);
  c += uGlow * (pow(s, 5.0) * 0.32 * (0.35 + 0.65 * low) + pow(s, 40.0) * 0.55);
  return c;
}

// rgb: fog colour, a: amount.
vec4 fogAt(vec3 wp) {
  vec3 v = wp - cameraPosition;
  float dist = length(v);
  v /= max(dist, 1e-4);
  float b = uFog.y;
  float dy = v.y * dist * b;
  float integ = abs(dy) < 1e-3 ? 1.0 : (1.0 - exp(-dy)) / dy;
  float od = uFog.x * exp(-max(cameraPosition.y - uFog.z, -20.0) * b) * integ * dist + uFog.w * dist;
#ifdef FOG_NOISE
  if (uIndoor < 0.5) od *= 0.72 + 0.56 * texture(uNoise, (wp.xz + uOriginMod) / 512.0 + uTime * 0.0006).r;
#endif
  float f = 1.0 - exp(-od);
  if (uIndoor > 0.5) return vec4(uHorizon, f);
  vec3 fd = normalize(vec3(v.x, max(v.y, 0.0) * 0.45 + 0.015, v.z));
  return vec4(skyBase(fd), f);
}
vec3 applyFog(vec3 col, vec3 wp) { vec4 f = fogAt(wp); return mix(col, f.rgb, f.a); }
`;

/** Turf colour by region, shared by the ground and the blades growing on it. */
export const TURF = /* glsl */ `
vec3 turfColor(float wg, float wm, float wf, float wc, float wo, float big, float mid) {
  return wg * mix(vec3(0.17, 0.24, 0.075), vec3(0.3, 0.33, 0.12), mid)
       + wo * mix(vec3(0.27, 0.215, 0.078), vec3(0.4, 0.31, 0.125), big * 0.6 + mid * 0.4)
       + wm * mix(vec3(0.21, 0.23, 0.13), vec3(0.32, 0.3, 0.185), mid)
       + wf * mix(vec3(0.17, 0.2, 0.1), vec3(0.28, 0.27, 0.15), mid)
       + wc * mix(vec3(0.2, 0.25, 0.1), vec3(0.33, 0.33, 0.16), mid);
}
`;

/** Ground heights around the player: height, grass density, blade height, packed region weights. */
export const GROUNDMAP = /* glsl */ `
uniform sampler2D uGround;
uniform vec4 uGroundInfo; // render-space origin xz, texel metres, texels per side (0 = unavailable)
vec4 groundTexel(ivec2 i) { return texelFetch(uGround, clamp(i, ivec2(0), ivec2(int(uGroundInfo.w) - 1)), 0); }
bool groundInside(vec2 p) { vec2 q = (p - uGroundInfo.xy) / uGroundInfo.z; return q.x >= 0.0 && q.y >= 0.0 && q.x < uGroundInfo.w - 1.0 && q.y < uGroundInfo.w - 1.0; }
// Same diagonal as the terrain mesh.
vec4 groundSample(vec2 p, out vec4 nearest) {
  vec2 q = (p - uGroundInfo.xy) / uGroundInfo.z;
  ivec2 i = ivec2(floor(q));
  vec2 f = fract(q);
  vec4 a = groundTexel(i), b = groundTexel(i + ivec2(1, 0)), c = groundTexel(i + ivec2(0, 1)), d = groundTexel(i + ivec2(1, 1));
  nearest = f.x < 0.5 ? (f.y < 0.5 ? a : c) : (f.y < 0.5 ? b : d);
  return f.x + f.y <= 1.0 ? a + (b - a) * f.x + (c - a) * f.y : d + (c - d) * (1.0 - f.x) + (b - d) * (1.0 - f.y);
}
`;

/** Clouds and stars on top of skyBase. */
export const SKY_FULL = /* glsl */ `
uniform vec3 uCloudLit;
uniform vec3 uCloudDark;
uniform vec4 uCloud; // coverage, speed offset x, z, star amount
vec3 skyFull(vec3 d) {
  vec3 c = skyBase(d);
  if (d.y > 0.005) {
    vec2 p = d.xz / (d.y + 0.16);
    vec2 w = uCloud.yz;
    float n1 = texture(uNoise, p * 0.055 + w).r;
    float n = n1 * 0.62 + texture(uNoise, p * 0.13 + w * 1.7 + n1 * 0.05).g * 0.3 + texture(uNoise, p * 0.31 + w * 2.6).b * 0.13;
    float cov = 1.0 - uCloud.x;
    float dens = smoothstep(cov, cov + 0.3, n);
    vec2 toSun = uSunDir.xz / (abs(uSunDir.y) + 0.35);
    float n2 = texture(uNoise, (p + toSun * 0.5) * 0.055 + w).r * 0.62 + texture(uNoise, (p + toSun * 0.35) * 0.13 + w * 1.7 + n1 * 0.05).g * 0.38;
    float lit = clamp(0.55 + (n - n2) * 2.6 - dens * 0.25, 0.0, 1.0);
    float s = max(dot(d, uSunDir), 0.0);
    vec3 cc = mix(uCloudDark, uCloudLit, lit) + uGlow * pow(s, 9.0) * (1.0 - dens * 0.6) * 0.9;
    // High streaks of cirrus.
    float ci = texture(uNoise, vec2(p.x * 0.016 + p.y * 0.01, p.y * 0.07 - p.x * 0.02) + w * 0.6).g;
    float cirrus = smoothstep(0.52, 0.95, ci) * 0.4;
    float fade = smoothstep(0.015, 0.24, d.y);
    c = mix(c, uCloudLit * 0.9 + uGlow * pow(s, 6.0) * 0.5, cirrus * fade);
    c = mix(c, cc, dens * fade * 0.9);
    if (uCloud.w > 0.01) {
      vec3 q = floor(d * 190.0);
      float h = fract(sin(dot(q, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
      vec3 f = fract(d * 190.0) - 0.5;
      c += step(0.9972, h) * smoothstep(0.4, 0.0, length(f)) * uCloud.w * (1.0 - dens) * fade * vec3(0.9, 0.95, 1.1) * (0.4 + 0.6 * fract(h * 917.0));
    }
  }
  return c;
}
`;

export const LIGHTING = /* glsl */ `
uniform vec3 uAmbUp;
uniform vec3 uAmbDown;
uniform vec3 uAmbSide;
uniform float uNight;
#if SHADOWS > 0
uniform sampler2DShadow uShadow0;
uniform mat4 uShadowMat0;
uniform vec4 uShadowInfo; // texel0, range0, texel1, range1
#endif
#if SHADOWS > 1
uniform sampler2DShadow uShadow1;
uniform mat4 uShadowMat1;
#endif
#if LIGHTS > 0
uniform vec4 uLightPos[LIGHTS]; // xyz, radius
uniform vec4 uLightCol[LIGHTS]; // rgb, room
#endif

#if SHADOWS > 0
float pcf(sampler2DShadow m, vec3 c, float t) {
#if SHADOW_TAPS > 4
  float s = 0.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) s += texture(m, vec3(c.xy + vec2(i, j) * t * 1.15, c.z));
  return s / 9.0;
#elif SHADOW_TAPS > 1
  float s = texture(m, vec3(c.xy + vec2(-0.6, -0.25) * t, c.z));
  s += texture(m, vec3(c.xy + vec2(0.25, -0.6) * t, c.z));
  s += texture(m, vec3(c.xy + vec2(0.6, 0.25) * t, c.z));
  s += texture(m, vec3(c.xy + vec2(-0.25, 0.6) * t, c.z));
  return s * 0.25;
#else
  return texture(m, c);
#endif
}
#endif

float sunShadow(vec3 wp, vec3 n) {
#if SHADOWS > 0
  float dist = distance(wp, cameraPosition);
  vec3 c = (uShadowMat0 * vec4(wp + n * uShadowInfo.x * 1.6, 1.0)).xyz;
  vec3 e = abs(c - 0.5);
  float edge = max(e.x, max(e.y, e.z));
#if SHADOWS > 1
  if (edge < 0.48) return pcf(uShadow0, c, SHADOW_TEXEL);
  c = (uShadowMat1 * vec4(wp + n * uShadowInfo.z * 1.6, 1.0)).xyz;
  e = abs(c - 0.5);
  edge = max(e.x, max(e.y, e.z));
  if (edge > 0.497) return 1.0;
  return mix(pcf(uShadow1, c, SHADOW_TEXEL), 1.0, smoothstep(0.4, 0.497, edge));
#else
  if (edge > 0.497) return 1.0;
  return mix(pcf(uShadow0, c, SHADOW_TEXEL), 1.0, smoothstep(0.4, 0.497, edge));
#endif
#else
  return 1.0;
#endif
}

float ggx(float nh, float r) {
  float a = r * r; a *= a;
  float d = nh * nh * (a - 1.0) + 1.0;
  return a / (3.14159 * d * d + 1e-5);
}

vec3 ambient(vec3 n) {
  return mix(uAmbDown, uAmbUp, n.y * 0.5 + 0.5) + uAmbSide * (1.0 - abs(n.y));
}

// room: 0 outside, 1..254 interior rooms, 255 passage.
vec3 pointLights(vec3 wp, vec3 n, vec3 v, float rough, vec3 alb, float room) {
  vec3 sum = vec3(0.0);
#if LIGHTS > 0
  for (int i = 0; i < LIGHTS; i++) {
    if (abs(uLightCol[i].w - room) > 0.5) continue;
    vec3 d = uLightPos[i].xyz - wp;
    float r2 = dot(d, d), R = uLightPos[i].w;
    float q = r2 / (R * R);
    if (q >= 1.0) continue;
    float w = 1.0 - q * q; w *= w;
    vec3 l = d * inversesqrt(r2);
    float nl = max(dot(n, l) * 0.82 + 0.18, 0.0);
    float sp = ggx(max(dot(n, normalize(l + v)), 0.0), max(rough, 0.18)) * 0.05 * step(0.0, dot(n, l));
    sum += uLightCol[i].rgb * (w / (r2 + 1.2)) * (alb * nl + sp);
  }
#endif
  return sum;
}

vec3 envReflection(vec3 r, float room) {
  if (room > 254.5) return vec3(0.02);
  if (uIndoor > 0.5) return mix(uAmbDown, uAmbUp, smoothstep(-0.4, 0.6, r.y)) * 0.8;
  return r.y > 0.0 ? skyBase(r) : mix(uHorizon, uAmbDown, 0.6) * 0.5;
}

// Passages are lit by constants alone so that both of their ends always match.
const vec3 PASSAGE_AMB = vec3(0.075, 0.062, 0.05);

vec3 shade(vec3 alb, vec3 n, vec3 ng, vec3 v, vec3 wp, float rough, float ao, float sky, float room, float f0) {
  vec3 amb, col;
  float nv = max(dot(n, v), 0.0);
  float fr = f0 + (1.0 - f0) * pow(1.0 - nv, 5.0) * (1.0 - rough * 0.7);
  if (room > 254.5) {
    amb = PASSAGE_AMB + ambient(n) * 0.35 * sky;
    col = alb * amb * ao;
  } else {
    amb = ambient(n) * sky;
    col = alb * amb * ao;
    if (uIndoor < 0.5) {
      float nl = dot(n, uSunDir);
      if (nl > 0.0) {
        float sh = sunShadow(wp, ng);
        vec3 h = normalize(uSunDir + v);
        col += uSunCol * nl * sh * (alb + fr * ggx(max(dot(n, h), 0.0), max(rough, 0.12)) * 0.25);
      }
    }
  }
  col += envReflection(reflect(-v, n), room) * fr * (1.0 - rough) * (1.0 - rough) * ao;
  col += pointLights(wp, n, v, rough, alb, room);
  return col;
}
`;
