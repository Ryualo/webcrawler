/** Service worker: owns data, settings, provider calls and long jobs. */
import { IndexedDb } from '../core/db';
import { serveExtension, SpidarError } from '../core/rpc';
import type { CompletionRequest, Completion } from '../ai/providers';
import { createServices, PAGE_METHODS, type DeviceHost, type GazeHost } from '../core/services';
import { defaultSettings, LEGACY_CONFIG_KEYS, migrateLegacyConfig, normalizeSettings, type Secrets, type Settings } from '../core/settings';
import type { GazeSample, GazeStatus } from '../gaze/types';

declare const chrome: any;

const SETTINGS = 'spidar_settings_v3', SECRETS = 'spidar_secrets_v3', MIGRATED = 'spidar_migrated_v3';
const LEGACY_VAULTS = ['spidar_neural_memory_v2_6', 'spidar_neural_vault_v2_5', 'spidar_neural_memory_v2_5', 'spidar_memory_v2_5', 'neurons'];
const local = chrome.storage.local;

// Websites' content scripts share an extension's storage by default. Close that.
const locked = local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })?.catch(() => undefined);

let cache: { settings: Settings; secrets: Secrets } | null = null;
let loading: Promise<{ settings: Settings; secrets: Secrets }> | null = null;

const db = new IndexedDb();

const load = () => {
  if (cache) return Promise.resolve(cache);
  loading ||= (async () => {
    await locked;
    const got = await local.get([SETTINGS, SECRETS]);
    cache = { settings: normalizeSettings(got[SETTINGS] || defaultSettings()), secrets: got[SECRETS] || {} };
    return cache;
  })().finally(() => (loading = null));
  return loading;
};

/** Tells extension pages and, for page-facing events, the tabs too. */
function emit(event: string, data?: any) {
  chrome.runtime.sendMessage({ spidarEvent: event, data }).catch(() => undefined);
  if (event === 'settings' || event === 'gaze' || event === 'device')
    chrome.tabs.query({}).then((tabs: any[]) => tabs.forEach((t) => t.id && chrome.tabs.sendMessage(t.id, { spidarEvent: event, data }).catch(() => undefined)));
}

let holds = 0, pulse: any = 0;
async function hold<T>(p: Promise<T>): Promise<T> {
  if (!holds++) pulse = setInterval(() => chrome.runtime.getPlatformInfo(() => undefined), 20_000);
  try {
    return await p;
  } finally {
    if (!--holds) clearInterval(pulse);
  }
}

// ── Offscreen document: camera tracking and on-device models ───────────────

const OFFSCREEN = 'offscreen.html';
let opening: Promise<void> | null = null;

const hasOffscreen = async () => (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0;

async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  opening ||= chrome.offscreen
    .createDocument({ url: OFFSCREEN, reasons: ['USER_MEDIA', 'WORKERS'], justification: 'Runs on-device language models and, only after you turn on Camera Mode, on-device gaze estimation.' })
    .finally(() => (opening = null));
  await opening;
}

async function offscreen(cmd: string, params?: any): Promise<any> {
  await ensureOffscreen();
  for (let i = 0; ; i++) {
    try {
      const r = await chrome.runtime.sendMessage({ spidarOffscreen: cmd, params });
      if (!r) throw new Error('no reply');
      if (!r.ok) throw new SpidarError(r.error.code || 'offscreen', r.error.message);
      return r.result;
    } catch (e) {
      if (e instanceof SpidarError || i >= 20) throw e;
      await new Promise((ok) => setTimeout(ok, 100)); // its script is still loading
    }
  }
}

// The document asks to be closed once nothing has needed it for a while. That frees its models' memory.
chrome.runtime.onMessage.addListener((m: any, sender: any) => {
  if (sender.id !== chrome.runtime.id || sender.tab) return;
  if (m?.spidarIdle) void chrome.offscreen.closeDocument().catch(() => undefined);
  if (m?.spidarDevice) void services.deviceChanged(m.spidarDevice);
});

const deviceHost: DeviceHost = {
  status: () => offscreen('device.status'),
  download: (id) => offscreen('device.download', { id }),
  cancel: (id) => offscreen('device.cancel', { id }),
  remove: (id) => offscreen('device.remove', { id }),
  async complete(r: CompletionRequest, onDelta, signal) {
    await offscreen('device.status'); // opens the document and waits until it answers
    return new Promise<Completion>((ok, no) => {
      const port = chrome.runtime.connect({ name: 'spidar-device' });
      const end = (f: () => void) => (signal.removeEventListener('abort', stop), port.disconnect(), f());
      const stop = () => end(() => no(signal.reason));
      signal.addEventListener('abort', stop, { once: true });
      port.onDisconnect.addListener(() => no(new SpidarError('offscreen', 'It was closed before it finished. Try again.')));
      port.onMessage.addListener((m: any) => {
        if (m.delta) onDelta(m.delta);
        else if (m.result) end(() => ok(m.result));
        else if (m.error) end(() => no(new SpidarError(m.error.code || 'device', m.error.message)));
      });
      port.postMessage({ model: r.model, system: r.system, turns: r.turns.map(({ role, text }) => ({ role, text })), maxTokens: r.maxTokens, temperature: r.temperature, json: r.json, schema: r.schema });
    });
  }
};

let gaze: GazeStatus = { phase: 'off', calibration: null };
const setGaze = (g: GazeStatus) => {
  const changed = g.phase !== gaze.phase || g.error !== gaze.error || g.calibration?.at !== gaze.calibration?.at;
  gaze = g;
  chrome.action.setBadgeText({ text: g.phase === 'running' || g.phase === 'starting' ? 'CAM' : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#c2410c' });
  if (changed) emit('gaze', g);
  return g;
};

const gazeHost: GazeHost = {
  async status() {
    // After a worker restart, the camera may still be running over there.
    if (await hasOffscreen()) return setGaze(await offscreen('gaze.status'));
    const saved = await db.get<any>('meta', 'gaze-calibration');
    return setGaze({ ...gaze, phase: gaze.phase === 'error' ? 'error' : 'off', calibration: saved?.report || null });
  },
  async start() {
    setGaze({ ...gaze, phase: 'starting', error: undefined });
    try {
      return setGaze(await offscreen('gaze.start'));
    } catch (e: any) {
      return setGaze({ ...gaze, phase: 'error', error: e.message });
    }
  },
  async stop() {
    if (!(await hasOffscreen())) return setGaze({ ...gaze, phase: 'off', error: undefined });
    return setGaze(await offscreen('gaze.stop'));
  },
  calibrate: async (p) => {
    const r = await offscreen('gaze.calibrate', p);
    if (p.action === 'finish') setGaze(await offscreen('gaze.status'));
    return r;
  },
  async hint(p) {
    if (await hasOffscreen()) await offscreen('gaze.hint', p);
  },
  async forget() {
    await db.delete('meta', 'gaze-calibration');
    await db.delete('meta', 'gaze-clicks');
    if (await hasOffscreen()) await offscreen('gaze.forget');
    setGaze({ ...gaze, calibration: null });
  }
};

// Estimates go only to the tab in front, and never to storage.
chrome.runtime.onConnect.addListener((port: any) => {
  if (port.name !== 'spidar-gaze' || port.sender?.id !== chrome.runtime.id || port.sender?.tab) return;
  let tab: number | null = null, checked = 0;
  port.onMessage.addListener(async (m: { sample?: GazeSample; status?: GazeStatus }) => {
    if (m.status) setGaze(m.status);
    if (!m.sample) return;
    if (Date.now() - checked > 700) {
      checked = Date.now();
      const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      tab = t?.id ?? null;
    }
    const msg = { spidarEvent: 'gaze.sample', data: m.sample };
    if (tab) chrome.tabs.sendMessage(tab, msg).catch(() => undefined);
    chrome.runtime.sendMessage(msg).catch(() => undefined);
  });
  port.onDisconnect.addListener(() => {
    if (gaze.phase === 'running') void gazeHost.status().catch(() => undefined);
  });
});

// ── Services ───────────────────────────────────────────────────────────────

const open = async (view: string) => {
  const url = chrome.runtime.getURL(`index.html#${view}`);
  const [tab] = await chrome.tabs.query({ url: chrome.runtime.getURL('index.html') + '*' });
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true, url });
    if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
  } else await chrome.tabs.create({ url });
};

const services = createServices({
  db,
  settings: {
    load: async () => {
      await migrated;
      return load();
    },
    async saveSettings(s) {
      const c = await load();
      cache = { ...c, settings: s };
      await local.set({ [SETTINGS]: s });
    },
    async saveSecrets(s) {
      const c = await load();
      cache = { ...c, secrets: s };
      await local.set({ [SECRETS]: s });
    }
  },
  onDeviceEmbedder: { embed: (texts) => offscreen('embed', { texts }) },
  emit,
  gaze: gazeHost,
  device: deviceHost,
  open,
  hold
});

/**
 * Moves v2.x data over once. Old records are kept until the new ones are
 * written, and the old key-bearing records are then deleted.
 */
async function migrate() {
  await locked;
  const all = await local.get(null);
  if (all[MIGRATED]) return;
  if (!all[SETTINGS]) {
    const m = migrateLegacyConfig(all);
    if (m) {
      await local.set({ [SETTINGS]: m.settings, [SECRETS]: m.secrets });
      cache = null;
    }
  }
  const { memory } = services;
  let count = 0;
  for (const k of LEGACY_VAULTS) if (all[k]) count += (await memory.importVault(all[k])).imported;
  if (Array.isArray(all.memoryFacts)) count += (await memory.importVault({ facts: all.memoryFacts })).imported;
  await local.set({ [MIGRATED]: { at: Date.now(), items: count } });
  await local.remove([...LEGACY_CONFIG_KEYS, ...LEGACY_VAULTS, 'memoryFacts', 'spidar_active_tab_context_v2_7']);
  if (count) void hold(memory.reindex()).catch(() => undefined);
}
// Memory import must not wait on `migrated`, which it is part of.
const migrated: Promise<void> = Promise.resolve().then(migrate).catch((e) => console.warn('[SPIDAR] Migration will retry on next start:', e));

const gated = (table: any) =>
  Object.fromEntries(Object.entries(table).map(([k, f]: any) => [k, async (p: any, c: any) => (await migrated, f(p, c))])) as any;
serveExtension(gated(services.handlers), gated(services.streams), PAGE_METHODS);

// ── Long research jobs survive worker restarts ─────────────────────────────

chrome.alarms.create('spidar-research', { periodInMinutes: 1 });
const recover = async () => {
  await migrated;
  await services.research.recover();
  if (services.research.busy && !holds)
    void hold(
      (async () => {
        while (services.research.busy) await new Promise((r) => setTimeout(r, 1000));
      })()
    );
};
chrome.alarms.onAlarm.addListener((a: any) => a.name === 'spidar-research' && void recover());
void recover();

// ── Browser entry points ───────────────────────────────────────────────────

const inject = async (tabId: number) => {
  try {
    await chrome.tabs.sendMessage(tabId, { spidarCommand: 'ping' });
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  }
};

chrome.runtime.onMessage.addListener((m: any, sender: any, reply: any) => {
  if (m?.spidarTab === undefined || sender.id !== chrome.runtime.id || !String(sender.url).startsWith(chrome.runtime.getURL(''))) return false;
  // Popup → current page.
  (async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id || !/^(https?|file):/.test(tab.url || '')) throw new SpidarError('page', 'SPIDAR can’t run on this page. Open a regular web page and try again.');
    await inject(tab.id);
    return chrome.tabs.sendMessage(tab.id, { spidarCommand: m.spidarTab, data: m.data });
  })().then(
    (result) => reply({ ok: true, result }),
    (e) => reply({ ok: false, error: { code: e.code, message: /Cannot access|cannot be scripted/i.test(e.message) ? 'The browser does not allow extensions on this page.' : e.message } })
  );
  return true;
});

chrome.runtime.onInstalled.addListener(({ reason }: any) => {
  if (reason === 'install') void open('welcome');
});

chrome.commands?.onCommand.addListener(async (cmd: string, tab: any) => {
  if (!['toggle', 'scroll'].includes(cmd) || !tab?.id || !/^(https?|file):/.test(tab.url || '')) return;
  try {
    await inject(tab.id);
    await chrome.tabs.sendMessage(tab.id, { spidarCommand: cmd });
  } catch {
    /* the browser forbids extensions on this page */
  }
});
