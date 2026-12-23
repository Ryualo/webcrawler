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
import { Drift, geometry, ROUGH_ERROR, RoughMap, type ScreenBox } from '../gaze/rough';
import type { CalibrationReport, GazeSample, GazeStatus } from '../gaze/types';
import { ON_DEVICE_SPACE } from '../memory/service';
import { DeviceEngine } from '../device/engine';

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

// ── Language models ────────────────────────────────────────────────────────

const engine = new DeviceEngine((state) => void chrome.runtime.sendMessage({ spidarDevice: state }).catch(() => undefined));

chrome.runtime.onConnect.addListener((p: any) => {
  if (p.name !== 'spidar-device' || p.sender?.id !== chrome.runtime.id || p.sender?.tab) return;
  const ac = new AbortController();
  p.onDisconnect.addListener(() => ac.abort(new DOMException('Closed', 'AbortError')));
  p.onMessage.addListener((request: any) => {
    engine.complete(request, (delta) => p.postMessage({ delta }), ac.signal).then(
      (result) => p.postMessage({ result }),
      (e) => !ac.signal.aborted && p.postMessage({ error: { code: e?.code, message: String(e?.message || e) } })
    );
  });
});

// The service worker may be asleep when this document stops being needed, so it asks to be closed.
let quiet = 0;
setInterval(() => {
  quiet = status.phase === 'running' || status.phase === 'starting' || engine.busy ? 0 : quiet + 1;
  if (quiet >= 4) void chrome.runtime.sendMessage({ spidarIdle: true }).catch(() => undefined);
}, 20_000);

// ── Gaze ───────────────────────────────────────────────────────────────────

const video = document.getElementById('v') as HTMLVideoElement;
let stream: MediaStream | null = null;
let landmarker: FL | null = null;
let model: Model | null = null;
let status: GazeStatus = { phase: 'off', calibration: null };
let timer = 0;
let port: any = null;
let cal: { samples: CalSample[]; screen: ScreenBox; point: number; target: { x: number; y: number; from: number; to: number } | null } | null = null;
const fx = new OneEuro(), fy = new OneEuro();
let run = 0;
const rough = new RoughMap(), drift = new Drift();
/** The calibrated map's miss as measured by clicks, once there are enough. */
let clickError: number | null = null;
/** The screen the reader's page is on. This document has none of its own. */
let screenBox: ScreenBox = { w: 1440, h: 900, left: 0, top: 0 };
/** The last second of eye positions, to look up what the eyes did at a click. */
let recent: { t: number; v: number[] }[] = [];
let lastT = 0;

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
  if (!model) {
    model = ((await db.get<any>('meta', 'gaze-calibration'))?.model as Model) || null;
    if (model) drift.load((await db.get<any>('meta', 'gaze-clicks'))?.list || []);
  }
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
  recent = [];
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
  // Leave the CPU at least as much rest as each frame cost; 15 fps at most: more would only cost battery.
  const spent = performance.now() - t0;
  timer = window.setTimeout(() => loop(mine), Math.max(66 - spent, spent, 8));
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
  recent.push({ t, v: f.v });
  while (recent.length > 40 || t - recent[0].t > 1200) recent.shift();
  const dt = Math.min(500, Math.max(1, t - lastT));
  lastT = t;
  if (!model) {
    const s = screenBox, p = rough.next(geometry(f.v, s), dt);
    return send({ face: true, rough: true, measured: rough.errorPx !== null, errorPx: rough.errorPx ?? Math.round(Math.hypot(s.w, s.h) * ROUGH_ERROR), x: fx.next(p.x * s.w, t) + (s.left || 0), y: fy.next(p.y * s.h, t) + (s.top || 0), confidence: vis.value * 0.65 });
  }
  const s = model.report.screen, errorPx = clickError ?? model.report.errorPx, err = errorPx / Math.hypot(s.w, s.h);
  const p = drift.fix(predict(model, f.v));
  // Being off the screen by no more than the known error most likely means its edge.
  const out = Math.max(0, Math.max(-p.x, p.x - 1, -p.y, p.y - 1) - err * 1.2);
  const edge = (v: number) => Math.max(-0.02, Math.min(1.02, v));
  const q = { good: 1, usable: 0.85, poor: 0.6 }[model.report.quality];
  send({ face: true, measured: true, errorPx, x: fx.next(edge(p.x) * s.w, t) + (s.left || 0), y: fy.next(edge(p.y) * s.h, t) + (s.top || 0), confidence: vis.value * q * Math.max(0, 1 - out * 5), note: out > 0.12 ? 'outside' : undefined });
}

let keeping = 0;
const keepClicks = () => (model ? db.put('meta', { id: 'gaze-clicks', list: drift.dump() }).catch(() => undefined) : undefined);

/** A click shows where the eyes were. Only positions and eye numbers are used, never what was clicked. */
function hint(p: { screen: ScreenBox; x?: number; y?: number; t?: number; read?: boolean }) {
  if (p.screen?.w > 0 && p.screen.h > 0) {
    if (p.screen.w !== screenBox.w || p.screen.h !== screenBox.h) rough.reset();
    screenBox = p.screen;
  }
  if (p.x === undefined || p.y === undefined || p.t === undefined || cal) return null;
  const near = recent.filter((r) => r.t > p.t! - 350 && r.t < p.t! + 60);
  if (near.length < 2) return null;
  const v = near[0].v.map((_, i) => near.map((r) => r.v[i]).sort((a, b) => a - b)[near.length >> 1]);
  const s = model?.report.screen || screenBox, at = { x: (p.x - (s.left || 0)) / s.w, y: (p.y - (s.top || 0)) / s.h };
  if (at.x < -0.02 || at.x > 1.02 || at.y < -0.02 || at.y > 1.02) return null;
  if (p.read) {
    if (!model) return null;
    drift.learnRead(predict(model, v), at);
  } else if (model) drift.learn(predict(model, v), at);
  if (model) {
    clickError = drift.errorPx(s); // judged by clicks alone
    clearTimeout(keeping);
    keeping = window.setTimeout(keepClicks, 2000);
  }
  else rough.learn(geometry(v, s), at, s);
  return null;
}

/** Earlier rounds on the same screen. */
const earlier = (s: ScreenBox) => (model?.report.screen.w === s.w && model.report.screen.h === s.h ? model.samples : undefined);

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
    cal.target = { x: (p.x - (cal.screen.left || 0)) / cal.screen.w, y: (p.y - (cal.screen.top || 0)) / cal.screen.h, from: now + 550, to: now + 1650 };
    await new Promise((r) => setTimeout(r, 1700));
    if (!cal) return null;
    cal.target = null;
    // How far off it is with the dots seen so far, for the circle on screen.
    if (cal.point < 6) return null;
    const m = fit(cal.samples, cal.screen, earlier(cal.screen));
    return 'error' in m ? null : m.report;
  }
  const known = earlier(cal.screen), before = known && (clickError ?? model!.report.errorPx);
  const r = fit(cal.samples, cal.screen, known);
  cal = null;
  if ('error' in r) throw Object.assign(new Error(r.error), { code: 'calibration' });
  r.report.round = ((known && model!.report.round) || 0) + 1;
  r.report.before = before;
  model = r;
  clickError = null;
  drift.reset();
  fx.reset();
  fy.reset();
  clearTimeout(keeping);
  await db.put('meta', { id: 'gaze-calibration', model: r, report: r.report });
  await keepClicks();
  setStatus({ calibration: r.report });
  return r.report;
}

const commands: Record<string, (p: any) => any> = {
  'device.status': () => engine.status(),
  'device.download': (p) => engine.download(p.id),
  'device.cancel': (p) => engine.cancel(p.id),
  'device.remove': (p) => engine.remove(p.id),
  embed: (p) => embed(p.texts),
  'gaze.status': async () => {
    await loadModel();
    return (status = { ...status, calibration: model?.report || null });
  },
  'gaze.start': start,
  'gaze.stop': () => stop(),
  'gaze.calibrate': calibrate,
  'gaze.hint': hint,
  'gaze.forget': () => {
    model = null;
    rough.reset();
    clickError = null;
    clearTimeout(keeping);
    drift.reset();
    setStatus({ calibration: null });
    return null;
  }
};

chrome.runtime.onMessage.addListener((m: any, sender: any, reply: any) => {
  const f = m?.spidarOffscreen && sender.id === chrome.runtime.id && !sender.tab && commands[m.spidarOffscreen];
  if (!f) return false;
  Promise.resolve()
    .then(() => ((quiet = 0), f(m.params)))
    .then((result) => reply({ ok: true, result: result ?? null }), (e) => reply({ ok: false, error: { code: e?.code, message: String(e?.message || e) } }));
  return true;
});
