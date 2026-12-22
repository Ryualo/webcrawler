/**
 * Offscreen document: the only place camera frames exist. Frames are read from
 * the video element, turned into numbers by an on-device model, and dropped.
 * Nothing here records, stores or sends an image.
 */
import type { FaceLandmarker as FL } from '@mediapipe/tasks-vision';
import type { TextEmbedder as TE } from '@mediapipe/tasks-text';
import { IndexedDb } from '../core/db';
import { features, visibility } from '../gaze/features';
import { fit, OneEuro, predict, type CalSample, type Model } from '../gaze/calibration';
import type { CalibrationReport, GazeSample, GazeStatus } from '../gaze/types';
import { ON_DEVICE_SPACE } from '../memory/service';

declare const chrome: any;
const url = (p: string) => chrome.runtime.getURL(p);
const db = new IndexedDb();

// ── Embeddings ─────────────────────────────────────────────────────────────

let embedder: Promise<TE> | null = null;
const getEmbedder = () =>
  (embedder ||= (async () => {
    const { TextEmbedder } = await import('@mediapipe/tasks-text');
    return TextEmbedder.createFromOptions({ wasmLoaderPath: url('wasm/text_wasm_internal.js'), wasmBinaryPath: url('wasm/text_wasm_internal.wasm') } as any, {
      baseOptions: { modelAssetPath: url('models/use.tflite') }, l2Normalize: true
    });
  })().catch((e) => {
    embedder = null;
    throw e;
  }));

async function embed(texts: string[]) {
  const m = await getEmbedder();
  return { vectors: texts.map((t) => m.embed(t.slice(0, 2000) || ' ').embeddings[0].floatEmbedding as number[]), space: ON_DEVICE_SPACE };
}

// ── Gaze ───────────────────────────────────────────────────────────────────

const video = document.getElementById('v') as HTMLVideoElement;
let stream: MediaStream | null = null;
let landmarker: FL | null = null;
let model: Model | null = null;
let status: GazeStatus = { phase: 'off', calibration: null };
let timer = 0;
let port: any = null;
let cal: { samples: CalSample[]; screen: { w: number; h: number }; point: number; target: { x: number; y: number; from: number; to: number } | null } | null = null;
const fx = new OneEuro(), fy = new OneEuro();
let run = 0;

const post = (m: any) => {
  try {
    port ||= connect();
    port.postMessage(m);
  } catch {
    port = null; // the worker is restarting; the next sample reconnects
  }
};
const connect = () => {
  const p = chrome.runtime.connect({ name: 'spidar-gaze' });
  p.onDisconnect.addListener(() => (port = null));
  return p;
};

const setStatus = (s: Partial<GazeStatus>) => {
  status = { ...status, ...s };
  post({ status });
  return status;
};

const cameraError = (e: any) =>
  ({
    NotAllowedError: 'Camera access is not allowed. Open Camera Mode in SPIDAR and allow it, or check the browser’s and system’s camera settings.',
    NotFoundError: 'No camera was found.',
    NotReadableError: 'The camera is in use by another app.',
    OverconstrainedError: 'This camera does not support the needed resolution.'
  })[e?.name as string] || `The camera could not start: ${e?.message || e}`;

async function loadModel(): Promise<Model | null> {
  if (!model) model = ((await db.get<any>('meta', 'gaze-calibration'))?.model as Model) || null;
  return model;
}

async function start(): Promise<GazeStatus> {
  if (status.phase === 'running' || status.phase === 'starting') return status;
  const mine = ++run;
  setStatus({ phase: 'starting', error: undefined });
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 }, facingMode: 'user' } });
    if (mine !== run) {
      s.getTracks().forEach((t) => t.stop());
      return status;
    }
    stream = s;
    s.getVideoTracks()[0].addEventListener('ended', () => {
      if (mine === run) stop('The camera was disconnected or turned off.');
    });
    video.srcObject = s;
    await video.play();
    const { FaceLandmarker } = await import('@mediapipe/tasks-vision');
    const lm = await FaceLandmarker.createFromOptions({ wasmLoaderPath: url('wasm/vision_wasm_internal.js'), wasmBinaryPath: url('wasm/vision_wasm_internal.wasm') } as any, {
      baseOptions: { modelAssetPath: url('models/face_landmarker.task'), delegate: 'CPU' },
      runningMode: 'VIDEO', numFaces: 1, outputFacialTransformationMatrixes: true
    });
    if (mine !== run) {
      lm.close();
      return status;
    }
    landmarker = lm;
    await loadModel();
    fx.reset();
    fy.reset();
    setStatus({ phase: 'running', calibration: model?.report || null, startedAt: Date.now() });
    loop(mine);
    return status;
  } catch (e: any) {
    if (mine === run) stop(cameraError(e));
    return status;
  }
}

function stop(error?: string): GazeStatus {
  run++;
  clearTimeout(timer);
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  video.srcObject = null;
  landmarker?.close();
  landmarker = null;
  cal = null;
  return setStatus({ phase: error ? 'error' : 'off', error, startedAt: undefined });
}

let lastFrame = -1, lastStamp = 0;
function loop(mine: number) {
  if (mine !== run) return;
  const t0 = performance.now();
  try {
    if (video.readyState >= 2 && video.currentTime !== lastFrame) {
      lastFrame = video.currentTime;
      const stamp = Math.max(lastStamp + 1, Math.round(t0));
      lastStamp = stamp;
      handle(landmarker!.detectForVideo(video, stamp));
    }
  } catch (e: any) {
    return void stop(`Gaze estimation stopped: ${e?.message || e}`);
  }
  // Leave the CPU at least as much rest as each frame cost; 20 fps at most.
  const spent = performance.now() - t0;
  timer = window.setTimeout(() => loop(mine), Math.max(50 - spent, spent, 8));
}

function handle(r: ReturnType<FL['detectForVideo']>) {
  const t = Date.now(), lm = r.faceLandmarks?.[0];
  const send = (s: Partial<GazeSample>) => post({ sample: { t, face: false, x: null, y: null, confidence: 0, ...s } });
  const f = lm && features(lm, video.videoWidth / video.videoHeight, r.facialTransformationMatrixes?.[0]?.data);
  if (!f) {
    fx.reset();
    fy.reset();
    return send({ note: 'no-face' });
  }
  const vis = visibility(f);
  if (cal?.target && t >= cal.target.from && t <= cal.target.to && vis.value > 0.2) cal.samples.push({ v: f.v, x: cal.target.x, y: cal.target.y, point: cal.point });
  if (!vis.value) return send({ face: true, note: vis.note });
  if (!model) return send({ face: true, confidence: 0, note: 'uncalibrated' });
  const p = predict(model, f.v), { w, h } = model.report.screen;
  const out = Math.max(0, -p.x, p.x - 1, -p.y, p.y - 1);
  const x = fx.next(Math.max(-0.1, Math.min(1.1, p.x)) * w, t), y = fy.next(Math.max(-0.1, Math.min(1.1, p.y)) * h, t);
  const q = { good: 1, usable: 0.8, poor: 0.4 }[model.report.quality];
  send({ face: true, x, y, confidence: vis.value * q * Math.max(0, 1 - out * 5), note: out > 0.1 ? 'outside' : undefined });
}

async function calibrate(p: any): Promise<CalibrationReport | null> {
  if (p.action === 'begin') {
    if (status.phase !== 'running') throw Object.assign(new Error('Turn the camera on before calibrating.'), { code: 'camera' });
    cal = { samples: [], screen: p.screen, point: 0, target: null };
    return null;
  }
  if (p.action === 'cancel') {
    cal = null;
    return null;
  }
  if (!cal) throw Object.assign(new Error('Calibration was interrupted. Start it again.'), { code: 'calibration' });
  if (p.action === 'sample') {
    // Eyes need about half a second to land on a new target.
    const now = Date.now();
    cal.point++;
    cal.target = { x: p.x / cal.screen.w, y: p.y / cal.screen.h, from: now + 550, to: now + 1650 };
    await new Promise((r) => setTimeout(r, 1700));
    if (cal) cal.target = null;
    return null;
  }
  const r = fit(cal.samples, cal.screen);
  cal = null;
  if ('error' in r) throw Object.assign(new Error(r.error), { code: 'calibration' });
  model = r;
  await db.put('meta', { id: 'gaze-calibration', model: r, report: r.report });
  setStatus({ calibration: r.report });
  return r.report;
}

const commands: Record<string, (p: any) => any> = {
  embed: (p) => embed(p.texts),
  'gaze.status': async () => {
    await loadModel();
    return (status = { ...status, calibration: model?.report || null });
  },
  'gaze.start': start,
  'gaze.stop': () => stop(),
  'gaze.calibrate': calibrate,
  'gaze.forget': () => {
    model = null;
    setStatus({ calibration: null });
    return null;
  }
};

chrome.runtime.onMessage.addListener((m: any, sender: any, reply: any) => {
  const f = m?.spidarOffscreen && sender.id === chrome.runtime.id && !sender.tab && commands[m.spidarOffscreen];
  if (!f) return false;
  Promise.resolve()
    .then(() => f(m.params))
    .then((result) => reply({ ok: true, result: result ?? null }), (e) => reply({ ok: false, error: { code: e?.code, message: String(e?.message || e) } }));
  return true;
});
