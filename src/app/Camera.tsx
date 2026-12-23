/** Camera Mode setup. Permission, preview and calibration need a visible page. */
import React, { useEffect, useRef, useState } from 'react';
import { call, inExtension, onEvent } from '../core/rpc';
import { ViewportMap } from '../gaze/viewport';
import type { GazeSample } from '../gaze/types';
import { ago, Dots, useAction, useApi } from '../ui/bits';

const map = new ViewportMap();
const POINTS = [[0.5, 0.5], [0.06, 0.08], [0.94, 0.08], [0.94, 0.92], [0.06, 0.92], [0.5, 0.08], [0.94, 0.5], [0.5, 0.92], [0.06, 0.5], [0.28, 0.3], [0.72, 0.3], [0.72, 0.7], [0.28, 0.7]];
/** The next round looks at other places, so training fills in what lies between. */
const MORE = [[0.5, 0.42], [0.17, 0.18], [0.83, 0.18], [0.83, 0.82], [0.17, 0.82], [0.38, 0.12], [0.62, 0.12], [0.94, 0.3], [0.94, 0.7], [0.62, 0.9], [0.38, 0.9], [0.06, 0.7], [0.06, 0.3]];
const box = () => ({ w: screen.width, h: screen.height, left: (screen as any).availLeft || 0, top: (screen as any).availTop || 0 });
const REASON: Record<string, string> = { 'no-face': 'No face in view. Move in front of the camera.', 'eyes-closed': 'Eyes closed or hidden.', 'turned-away': 'Turn towards the screen.', outside: 'Looking outside the screen.' };

export function Camera() {
  const { data: g } = useApi('gaze.status', null, ['gaze']), act = useAction();
  const video = useRef<HTMLVideoElement>(null), stream = useRef<MediaStream | null>(null);
  const [sample, setSample] = useState<GazeSample | null>(null), [cal, setCal] = useState<{ i: number; hold: boolean; off: number | null } | null>(null), [cams, setCams] = useState<number | null>(null), [denied, setDenied] = useState(false), [spots, setSpots] = useState(POINTS);
  const run = g?.phase === 'running', stop = useRef(false);

  useEffect(() => {
    navigator.mediaDevices?.enumerateDevices().then((d) => setCams(d.filter((x) => x.kind === 'videoinput').length), () => setCams(0)) ?? setCams(0);
    navigator.permissions?.query({ name: 'camera' as any }).then((p) => (setDenied(p.state === 'denied'), (p.onchange = () => setDenied(p.state === 'denied'))), () => undefined);
    addEventListener('pointermove', map.learn);
    const off = onEvent((e, d) => e === 'gaze.sample' && setSample(d));
    return () => { removeEventListener('pointermove', map.learn); off(); stop.current = true; stream.current?.getTracks().forEach((t) => t.stop()); };
  }, []);
  // The preview is a second, local view of the camera. It ends with the page or the mode.
  useEffect(() => {
    let live = true;
    if (run) navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } }).then((s) => { if (!live) return s.getTracks().forEach((t) => t.stop()); stream.current = s; if (video.current) video.current.srcObject = s; }, () => undefined);
    return () => { live = false; stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; };
  }, [run]);

  const start = () => act.run('start', async () => {
    try { (await navigator.mediaDevices.getUserMedia({ video: true })).getTracks().forEach((t) => t.stop()); } catch (e: any) {
      throw new Error(e?.name === 'NotAllowedError' ? 'The browser did not allow the camera. Click the camera icon in the address bar to change that, and check the system’s privacy settings.' : e?.name === 'NotFoundError' ? 'No camera was found.' : e?.name === 'NotReadableError' ? 'The camera is in use by another app.' : `The camera could not start: ${e?.message}`);
    }
    const r = await call('gaze.start', null);
    void call('gaze.hint', { screen: box() });
    if (r.phase === 'error') throw new Error(r.error);
  });
  const calibrate = () => act.run('cal', async () => {
    stop.current = false;
    const spots = (c?.round || 0) % 2 ? MORE : POINTS;
    setSpots(spots);
    await document.documentElement.requestFullscreen?.().catch(() => undefined);
    await new Promise((r) => setTimeout(r, 700));
    try {
      await call('gaze.calibrate', { action: 'begin', screen: box() });
      let off: number | null = c ? sample?.errorPx || c.errorPx : null;
      for (let i = 0; i < spots.length; i++) {
        setCal({ i, hold: false, off });
        await new Promise((r) => setTimeout(r, 420));
        if (stop.current) break;
        setCal({ i, hold: true, off });
        const p = map.toScreen(spots[i][0] * innerWidth, spots[i][1] * innerHeight);
        off = (await call('gaze.calibrate', { action: 'sample', ...p }))?.errorPx ?? off;
      }
      if (stop.current) await call('gaze.calibrate', { action: 'cancel' });
      else await call('gaze.calibrate', { action: 'finish' });
    } finally {
      setCal(null);
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
    }
  });
  useEffect(() => {
    if (!cal) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && (stop.current = true), f = () => !document.fullscreenElement && (stop.current = true);
    addEventListener('keydown', k); document.addEventListener('fullscreenchange', f);
    return () => { removeEventListener('keydown', k); document.removeEventListener('fullscreenchange', f); };
  }, [!!cal]);

  const at = sample?.x != null && sample.y != null ? map.toViewport(sample.x, sample.y) : null, c = g?.calibration, rad = Math.min(360, sample?.errorPx || c?.errorPx || 80);
  if (!inExtension()) return <div className="page text"><h1>Camera Mode</h1><p className="sub">Camera Mode needs the installed extension, which keeps the video on your device. It is not available in this preview.</p></div>;
  return (
    <div className="page">
      <div><h1>Camera Mode</h1><p className="sub">SPIDAR can estimate which parts of a page you look at, point out sections that got little attention, and scroll as you read. It is off until you start it.</p></div>
      {(act.error || g?.error) && <p className="note bad" role="alert">{act.error || g?.error}</p>}
      {denied && !act.error && <p className="note warn">The browser is blocking the camera for SPIDAR. Allow it from the icon in the address bar.</p>}
      <div className="two">
        <div className="stack">
          {run ? <video ref={video} className="preview" autoPlay muted playsInline /> : <div className="box stack" style={{ minHeight: 260, alignContent: 'center' }}><h2>{cams === 0 ? 'No camera detected' : 'Camera is off'}</h2><p className="hint">The browser asks for permission first. While the camera runs, a “Camera on” label with a Stop button stays visible on every page.</p><div><button className="btn main" disabled={!!act.busy || cams === 0} onClick={start}>{act.busy === 'start' ? 'Starting' : 'Start camera'}</button></div></div>}
          {run && <div className="row wrap"><button className={`btn ${c ? '' : 'main'}`} disabled={!!act.busy || !sample?.face} onClick={calibrate}>{c ? 'Train more' : 'Calibrate'}</button><button className="btn" onClick={() => act.run('stop', () => call('gaze.stop', null))}>Stop camera</button></div>}
          {run && <p>{c ? 'You are set. Press Train more for another half minute: each round adds to the last and looks at new places, so it gets sharper. Clicking around on pages teaches it too.' : 'It works now, roughly. For paragraph-level results, calibrate once: it takes about half a minute.'}</p>}
          {run && <p className="hint" role="status">{sample ? (sample.note ? REASON[sample.note] : sample.rough ? 'Face found. The circle is a rough guess of where you look; calibrate to sharpen it.' : `Tracking, confidence ${Math.round(sample.confidence * 100)}%.`) : <Dots label="Loading the face model" />}</p>}
        </div>
        <div className="stack">
          <div className="box stack tight"><h3>Calibration</h3>{c ? <><p>Average error about <b className="num">{c.errorPx} px</b>, measured on points left out of the fit. Trained on {c.points} points.</p>{c.before ? <p className="hint">{c.errorPx < c.before * 0.95 ? `The last round made it sharper: ${c.before} px before, ${c.errorPx} px now.` : `The last round did not make it sharper (${c.before} px before). Try more light, sit closer, or keep your head stiller.`}</p> : null}<p className="hint">{c.quality === 'good' ? 'Good for telling paragraphs apart.' : c.quality === 'usable' ? 'Good for sections, rough for single paragraphs.' : 'Too rough to rely on. Try more light, less movement, and sit closer.'} Made {ago(c.at)}.</p><button className="btn small bare danger" style={{ justifySelf: 'start' }} onClick={() => call('gaze.forget', null)}>Start over</button></> : <p className="hint">Follow a dot with your eyes for about half a minute. Keep your head fairly still, with light in front of you.</p>}</div>
          <div className="box stack tight"><h3>Privacy</h3><p className="hint">Frames are analysed on this device and discarded at once. No image or video is saved or sent. SPIDAR keeps the calibration numbers and, per page, how long passages were probably looked at. You can delete both.</p></div>
          <div className="box stack tight"><h3>Accuracy</h3><p className="hint">Webcam gaze is an estimate. Glasses, low light, moving your head, or a second screen reduce it. Recalibrate when you change seat or screen.</p><a href="#settings">Attention settings</a></div>
        </div>
      </div>
      {run && !cal && at && sample!.confidence > 0.2 && <div className="gaze-cursor" style={{ position: 'fixed', left: at.x - rad, top: at.y - rad, width: 2 * rad, height: 2 * rad, borderRadius: '50%', border: '1.5px solid var(--accent)', opacity: 0.2 + sample!.confidence * 0.5, pointerEvents: 'none' }} />}
      {cal && <div className="calib"><p className="hint" style={{ maxWidth: 320, opacity: cal.i ? 0 : 1, marginTop: 130 }}>Look at the dot until it moves. The circle is how far off SPIDAR still is. Press Esc to stop.</p>{cal.off !== null && <div className="learn" style={{ left: `${spots[cal.i][0] * 100}%`, top: `${spots[cal.i][1] * 100}%`, width: 2 * Math.min(cal.off, 420), height: 2 * Math.min(cal.off, 420) }} />}<div className={`dot ${cal.hold ? 'hold' : ''}`} style={{ left: `${spots[cal.i][0] * 100}%`, top: `${spots[cal.i][1] * 100}%` }} /><span className="faint" style={{ position: 'fixed', bottom: 14, left: '50%' }} aria-live="polite">{cal.i + 1}/{spots.length}{cal.off !== null && ` · off by about ${cal.off} px`}</span></div>}
    </div>
  );
}
