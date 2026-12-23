/** Web preview: the same engine, hosted by the page. No camera, no on-device embeddings. */
import { IndexedDb } from '../core/db';
import { emitLocal, mountLocal, SpidarError } from '../core/rpc';
import { createServices } from '../core/services';
import { defaultSettings, normalizeSettings } from '../core/settings';

export function mountPreview() {
  let settings = normalizeSettings(JSON.parse(localStorage.getItem('spidar_settings_v3') || 'null') || defaultSettings());
  let secrets: Record<string, string> = {}; // this session only: a shared web origin is no place for keys
  const off = { phase: 'off' as const, calibration: null };
  const s = createServices({
    db: new IndexedDb('spidar-preview'),
    settings: { load: async () => ({ settings, secrets }), saveSettings: async (x) => { settings = x; localStorage.setItem('spidar_settings_v3', JSON.stringify(x)); }, saveSecrets: async (x) => void (secrets = x) },
    onDeviceEmbedder: { embed: async () => null },
    emit: (e, d) => emitLocal(e, d),
    gaze: { status: async () => off, start: async () => { throw new SpidarError('preview', 'Camera Mode needs the installed extension.'); }, stop: async () => off, calibrate: async () => null, hint: async () => undefined, forget: async () => undefined },
    open: async (v) => void (location.hash = v),
    hold: (p) => p
  });
  mountLocal(s.handlers, s.streams);
  void s.research.recover();
}
