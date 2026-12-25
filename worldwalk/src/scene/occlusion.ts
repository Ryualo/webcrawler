import * as THREE from 'three';

const VERTEX = 'varying vec2 uvs; void main(){ uvs = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }';

const OCCLUSION = /* glsl */ `
varying vec2 uvs;
uniform sampler2D depth;
uniform mat4 unproject;
uniform mat4 project;
uniform vec2 texel;
uniform float radius;

vec3 viewAt(vec2 uv) {
  vec4 p = unproject * vec4(vec3(uv, texture2D(depth, uv).r) * 2. - 1., 1.);
  return p.xyz / p.w;
}
void main() {
  if (texture2D(depth, uvs).r >= 1.) { gl_FragColor = vec4(1.); return; }
  vec3 p = viewAt(uvs);
  if (-p.z > 90.) { gl_FragColor = vec4(1.); return; }
  // Take the smaller step on each axis so normals don't bend at silhouettes.
  vec3 r = viewAt(uvs + vec2(texel.x, 0.)) - p, l = p - viewAt(uvs - vec2(texel.x, 0.));
  vec3 u = viewAt(uvs + vec2(0., texel.y)) - p, d = p - viewAt(uvs - vec2(0., texel.y));
  vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
  float spin = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * 6.2831853;
  vec2 reach = radius * vec2(project[0][0], project[1][1]) * .5 / max(-p.z, .1);
  reach = min(reach, vec2(.18));
  float dark = 0.;
  for (int i = 0; i < 14; i++) {
    float k = (float(i) + .5) / 14.;
    float a = spin + float(i) * 2.3999632;
    vec3 v = viewAt(uvs + vec2(cos(a), sin(a)) * k * reach) - p;
    float len = length(v) + 1e-4;
    dark += max(0., dot(v / len, n) - .12) * smoothstep(radius * 1.6, radius * .3, len);
  }
  gl_FragColor = vec4(vec3(clamp(1. - dark / 14. * 2.1, 0., 1.)), 1.);
}`;

const COMPOSE = /* glsl */ `
varying vec2 uvs;
uniform sampler2D colour;
uniform sampler2D shade;
uniform vec2 texel;
void main() {
  float s = 0.;
  for (int x = -2; x < 2; x++) for (int y = -2; y < 2; y++) s += texture2D(shade, uvs + (vec2(float(x), float(y)) + .5) * texel).r;
  gl_FragColor = vec4(texture2D(colour, uvs).rgb * mix(.32, 1., s / 16.), 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Soft contact shadows computed from the depth buffer at half resolution. High profile only. */
export class OcclusionRenderer {
  private readonly main = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  private readonly half = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly occlusion: THREE.ShaderMaterial;
  private readonly compose: THREE.ShaderMaterial;
  private readonly quad: THREE.Mesh;
  private readonly stage = new THREE.Scene();

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
  ) {
    this.main.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    const base = { vertexShader: VERTEX, depthTest: false, depthWrite: false };
    this.occlusion = new THREE.ShaderMaterial({
      ...base, fragmentShader: OCCLUSION, toneMapped: false,
      uniforms: { depth: { value: this.main.depthTexture }, unproject: { value: camera.projectionMatrixInverse }, project: { value: camera.projectionMatrix }, texel: { value: new THREE.Vector2() }, radius: { value: 0.75 } },
    });
    this.compose = new THREE.ShaderMaterial({
      ...base, fragmentShader: COMPOSE, uniforms: { colour: { value: this.main.texture }, shade: { value: this.half.texture }, texel: { value: new THREE.Vector2() } },
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.occlusion);
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
  }

  setSize(width: number, height: number, ratio: number): void {
    const w = Math.max(1, Math.floor(width * ratio));
    const h = Math.max(1, Math.floor(height * ratio));
    this.main.setSize(w, h);
    this.half.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.occlusion.uniforms.texel.value.set(1 / w, 1 / h);
    this.compose.uniforms.texel.value.set(1 / this.half.width, 1 / this.half.height);
  }

  render(): void {
    const { renderer, quad } = this;
    renderer.setRenderTarget(this.main);
    renderer.render(this.scene, this.camera);
    quad.material = this.occlusion;
    renderer.setRenderTarget(this.half);
    renderer.render(this.stage, this.camera);
    quad.material = this.compose;
    renderer.setRenderTarget(null);
    renderer.render(this.stage, this.camera);
  }

  dispose(): void {
    this.main.depthTexture?.dispose();
    this.main.dispose();
    this.half.dispose();
    this.occlusion.dispose();
    this.compose.dispose();
    this.quad.geometry.dispose();
  }
}
