import type { PresetName } from './presets';

export interface Capabilities {
  webgl2: boolean;
  renderer: string;
  software: boolean;
  floatTargets: boolean;
  maxSamples: number;
  maxTexture: number;
  cores: number;
  /** GB, 0 if the browser does not say. */
  memory: number;
  suggested: PresetName;
  reason?: string;
}

/** Looks at what the browser reports. Only a starting point: measured frame times decide later. */
export function detectCapabilities(): Capabilities {
  const cores = navigator.hardwareConcurrency || 2;
  const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 0;
  const none: Capabilities = { webgl2: false, renderer: '', software: false, floatTargets: false, maxSamples: 0, maxTexture: 0, cores, memory, suggested: 'low' };
  let gl: WebGL2RenderingContext | null = null;
  try {
    const c = document.createElement('canvas');
    gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: false });
  } catch (e) {
    return { ...none, reason: String(e) };
  }
  if (!gl) return { ...none, reason: 'The browser did not provide a WebGL 2 context.' };

  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  const floatTargets = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  const maxSamples = gl.getParameter(gl.MAX_SAMPLES) as number;
  const maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
  const r = renderer.toLowerCase();
  const software = /swiftshader|llvmpipe|software|basic render|softpipe/.test(r);

  let suggested: PresetName = 'medium';
  if (software) suggested = 'low';
  else if (/nvidia|geforce|rtx|gtx|quadro/.test(r)) suggested = /rtx (30|40|50|60)\d\d/.test(r) ? 'ultra' : /rtx|gtx 1[06-9]\d\d/.test(r) ? 'high' : 'medium';
  else if (/radeon rx|radeon pro|arc\(tm\) [ab]/.test(r)) suggested = /rx (6[6-9]|7|9)\d\d/.test(r) ? 'ultra' : 'high';
  else if (/apple m\d|apple gpu/.test(r)) suggested = 'high';
  else if (/iris|xe graphics|radeon.*graphics|vega/.test(r)) suggested = 'medium';
  else if (/intel|hd graphics|uhd|mali|adreno|powervr/.test(r)) suggested = 'low';
  if (cores <= 2 || (memory > 0 && memory <= 2) || maxTexture < 4096) suggested = 'low';
  else if (cores <= 4 && memory > 0 && memory <= 4 && (suggested === 'high' || suggested === 'ultra')) suggested = 'medium';

  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return { webgl2: true, renderer, software, floatTargets, maxSamples, maxTexture, cores, memory, suggested };
}
