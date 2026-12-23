/** Builds every API handler. Runs in the service worker, or in-page for the web preview. */
import type { Db } from './db';
import type { Handlers, StreamHandlers } from './rpc';
import { SpidarError } from './rpc';
import { Mutex } from './util';
import { defaultSettings, normalizeSettings, toPublicSettings, type Secrets, type Settings } from './settings';
import { Orchestrator, type UsageRow, type UsageSink } from '../ai/orchestrator';
import { Tasks } from '../ai/tasks';
import { MemoryService, type Embedder } from '../memory/service';
import { findSources, Researcher } from '../research/crawler';
import { diff, record, type PageRecord } from '../research/changes';
import type { GazeStatus } from '../gaze/types';
import type { CalibrationReport } from '../gaze/types';
import type { DeviceRunner, ImagePart } from '../ai/providers';
import { BUILT_IN, DEVICE_PROVIDER, modelName, type DeviceModelState, type DeviceStatus } from '../device/models';

export interface SettingsStore {
  load(): Promise<{ settings: Settings; secrets: Secrets }>;
  saveSettings(s: Settings): Promise<void>;
  saveSecrets(s: Secrets): Promise<void>;
}

export interface GazeHost {
  status(): Promise<GazeStatus>;
  start(tabId?: number): Promise<GazeStatus>;
  stop(): Promise<GazeStatus>;
  calibrate(p: any): Promise<CalibrationReport | null>;
  hint(p: any): Promise<void>;
  forget(): Promise<void>;
}

export interface DeviceHost {
  status(): Promise<DeviceStatus>;
  download(id: string): Promise<void>;
  cancel(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  complete: DeviceRunner;
}

export interface Platform {
  db: Db;
  settings: SettingsStore;
  onDeviceEmbedder: Embedder;
  emit(event: string, data?: any): void;
  gaze: GazeHost;
  /** Absent where nothing can host a model, such as the web preview. */
  device?: DeviceHost;
  open(view: string): Promise<void>;
  /** Keeps the host process alive while work is pending. */
  hold<T>(p: Promise<T>): Promise<T>;
}

const localDay = () => new Date().toLocaleDateString('sv');

export function createServices(p: Platform) {
  const { db } = p;
  const usageLock = new Mutex();
  const usage: UsageSink = {
    record: (r) =>
      usageLock.run(async () => {
        const day = localDay(), id = `usage:${day}:${r.providerId}:${r.model}:${r.task}`;
        const row = (await db.get<any>('meta', id)) || { id, type: 'usage', day, model: r.model, providerId: r.providerId, task: r.task, calls: 0, failures: 0, input: 0, output: 0, estimated: false };
        row.calls++;
        if (r.failed) row.failures++;
        if (r.usage) {
          row.input += r.usage.input;
          row.output += r.usage.output;
          row.estimated ||= Boolean(r.usage.estimated);
        }
        await db.put('meta', row);
      }),
    async tokensToday() {
      const day = localDay();
      return (await db.all<any>('meta')).filter((r) => r.type === 'usage' && r.day === day && r.providerId !== DEVICE_PROVIDER).reduce((n, r) => n + r.input + r.output, 0);
    }
  };

  const ai = new Orchestrator(() => p.settings.load(), usage, undefined, undefined, p.device?.complete);
  const embedder: Embedder = { embed: async (texts) => (await ai.embed(texts)) ?? p.onDeviceEmbedder.embed(texts) };
  const memory = new MemoryService(db, embedder, () => p.emit('memory'));
  const tasks = new Tasks(ai, memory, (q) => findSources(q), p.onDeviceEmbedder);
  const research = new Researcher(db, ai, memory, (id) => p.emit('research', { id }));

  const forUi = async () => {
    const { settings, secrets } = await p.settings.load();
    return { settings, keyed: Object.keys(secrets).filter((k) => secrets[k]) };
  };
  const commit = async (s: Settings) => {
    await p.settings.saveSettings(normalizeSettings(s));
    p.emit('settings', toPublicSettings((await p.settings.load()).settings));
  };

  // ── Models on this computer ──────────────────────────────────────────────

  const settingsLock = new Mutex();
  /** Lists exactly the models that are ready, and answers with `prefer` wherever the reader has no other choice set. */
  const syncDevice = (st: DeviceStatus, prefer?: string) =>
    settingsLock.run(async () => {
      const { settings: s } = await p.settings.load();
      const old = s.providers.find((x) => x.id === DEVICE_PROVIDER);
      const ids = st.models.filter((m) => m.phase === 'ready').map((m) => m.id);
      if (st.builtIn === 'ready' && (prefer === BUILT_IN || old?.models.some((m) => m.id === BUILT_IN))) ids.push(BUILT_IN);
      const had = old?.models.map((m) => m.id) || [];
      if (!prefer && ids.length === had.length && ids.every((i) => had.includes(i))) return;
      const next = structuredClone(s);
      next.providers = next.providers.filter((x) => x.id !== DEVICE_PROVIDER);
      if (ids.length) next.providers.push({ id: DEVICE_PROVIDER, kind: 'device', label: 'On this device', baseUrl: '', headers: [], keyOptional: true, models: ids.map((id) => ({ id, name: modelName(id), contextWindow: 6144, vision: false, embedding: false })) });
      const pick = prefer && ids.includes(prefer) ? prefer : ids.find((i) => !had.includes(i)) || ids[0];
      for (const t of ['summarize', 'explain', 'chat'] as const) {
        const others = next.routes[t].filter((r) => r.providerId !== DEVICE_PROVIDER);
        const mine = next.routes[t].filter((r) => r.providerId === DEVICE_PROVIDER && ids.includes(r.model));
        next.routes[t] = others.length ? [...next.routes[t].filter((r) => others.includes(r) || mine.includes(r))] : prefer || !mine.length ? (pick ? [{ providerId: DEVICE_PROVIDER, model: pick }] : []) : mine;
      }
      await commit(next);
    });
  const noDevice: DeviceStatus = { models: [], builtIn: 'none', supported: false };
  const deviceStatus = async () => {
    if (!p.device) return noDevice;
    const st = await p.device.status();
    await syncDevice(st);
    return st;
  };
  const deviceChanged = async (m: DeviceModelState) => {
    if (m.phase === 'ready') await syncDevice(await p.device!.status(), m.id);
    p.emit('device', m);
  };

  const newest = <T extends Record<string, any>>(rows: T[], key: keyof T) => rows.sort((a, b) => b[key] - a[key]);

  const h: Handlers = {
    'settings.public': async () => toPublicSettings((await p.settings.load()).settings),
    'settings.get': forUi,
    'settings.save': async ({ settings }) => {
      const before = (await p.settings.load()).settings;
      await commit(settings);
      const after = await forUi();
      // Keys of deleted providers go with them.
      const { secrets } = await p.settings.load();
      const keep = Object.fromEntries(Object.entries(secrets).filter(([id]) => after.settings.providers.some((x) => x.id === id)));
      if (Object.keys(keep).length !== Object.keys(secrets).length) await p.settings.saveSecrets(keep);
      const was = before.routes.embed[0], is = after.settings.routes.embed[0];
      if (was?.model !== is?.model || was?.providerId !== is?.providerId) void p.hold(memory.reindex()).catch(() => undefined);
      return forUi();
    },
    'settings.setKey': async ({ providerId, key }) => {
      const { secrets } = await p.settings.load();
      const next = { ...secrets };
      if (key.trim()) next[providerId] = key.trim();
      else delete next[providerId];
      await p.settings.saveSecrets(next);
      return { keyed: Object.keys(next) };
    },
    'settings.speed': async ({ speed }) => {
      const { settings } = await p.settings.load();
      await commit({ ...settings, spider: { ...settings.spider, speed } });
      return toPublicSettings((await p.settings.load()).settings);
    },
    'settings.pace': async ({ wpm }) => {
      const { settings } = await p.settings.load();
      await commit({ ...settings, gaze: { ...settings.gaze, paceWpm: wpm } });
      return toPublicSettings((await p.settings.load()).settings);
    },
    'models.list': async ({ providerId }) => ai.listModels(providerId),
    'models.test': async (ref) => ai.test(ref),
    'device.status': deviceStatus,
    'device.download': async ({ id }) => {
      if (!p.device) throw new SpidarError('preview', 'Downloading a model needs the installed extension.');
      await p.device.download(id);
      return p.device.status();
    },
    'device.cancel': async ({ id }) => (await p.device?.cancel(id), p.device?.status() ?? noDevice),
    'device.use': async ({ id }) => {
      if (p.device) await syncDevice(await p.device.status(), id);
      return deviceStatus();
    },
    'device.remove': async ({ id }) => (await p.device?.remove(id), deviceStatus()),
    'usage.get': async () => (await db.all<any>('meta')).filter((r) => r.type === 'usage').sort((a, b) => b.day.localeCompare(a.day)) as UsageRow[],
    'usage.reset': async () => {
      const ids = (await db.all<any>('meta')).filter((r) => r.type === 'usage').map((r) => r.id);
      await db.delete('meta', ...ids);
      return null;
    },

    'page.explainImage': (a, c) =>
      p.hold(
        (async () => {
          if (!(await ai.configured('vision'))) throw new SpidarError('unconfigured', 'Explaining images needs an image-capable model. Choose one under Settings, Models.');
          return tasks.explainImage({ ...a, image: a.image || (await fetchImage(a.src)) }, c);
        })()
      ),
    'page.suggest': async (a, c) => {
      // Unasked-for lookups stay on this device: skip them if retrieval would call out.
      if (a.local && (await p.settings.load()).settings.routes.embed.length) return [];
      return p.hold(tasks.suggest(a, c));
    },
    'page.handoff': async ({ page, view }) => {
      await db.put('meta', { id: 'handed-page', page });
      await p.open(view);
      p.emit('handoff');
      return null;
    },
    'page.handed': async () => (await db.get<any>('meta', 'handed-page'))?.page || null,
    'page.fetch': ({ url }) => p.hold(research.readOne(url)),
    'page.visit': async ({ page }) => {
      const old = await db.get<PageRecord>('pages', page.url), now = record(page.url, page.title, page.blocks);
      if (now.blocks.length < 3) return { change: null };
      await db.put('pages', now);
      const all = (await db.all<PageRecord>('pages')).filter((r) => !r.id.startsWith('r:'));
      if (all.length > 300) await db.delete('pages', ...all.sort((a, b) => a.at - b.at).slice(0, all.length - 300).map((r) => r.id));
      return { change: old && now.at - old.at > 60_000 ? diff(old, now) : null };
    },

    'memory.view': () => memory.view(),
    'memory.count': async () => (await memory.view()).neurons.length,
    'memory.recall': ({ query, limit, excludeUrl }) => memory.recall(query, limit, { excludeUrl }),
    'memory.add': ({ items }) => p.hold(memory.ingest(items)),
    'memory.update': async ({ id, patch }) => (await memory.update(id, patch), null),
    'memory.relate': async ({ a, b, relation }) => (await memory.relate(a, b, relation), null),
    'memory.unrelate': async ({ a, b }) => (await memory.unrelate(a, b), null),
    'memory.merge': async ({ keep, drop }) => (await memory.merge(keep, drop), null),
    'memory.delete': async ({ ids }) => (await memory.remove(ids), null),
    'memory.clear': async () => (await memory.clear(), null),
    'memory.import': async ({ data }) => {
      const r = await memory.importVault(data);
      void p.hold(memory.reindex()).catch(() => undefined);
      return r;
    },
    'memory.reindex': () => p.hold(memory.reindex()),
    'memory.clusters': () => memory.clusters(),
    'memory.duplicates': () => memory.duplicates(),
    'memory.analyzeLinks': () => p.hold(tasks.analyzeLinks()),

    'sessions.save': async ({ session }) => {
      await db.put('sessions', session as any);
      p.emit('sessions');
      return null;
    },
    'sessions.list': async () => newest(await db.all<any>('sessions'), 'startedAt') as any,
    'sessions.delete': async ({ ids }) => (await db.delete('sessions', ...ids), p.emit('sessions'), null),

    'notes.list': async () => newest(await db.all<any>('notes'), 'updatedAt') as any,
    'notes.save': async ({ note }) => (await db.put('notes', note as any), p.emit('notes'), null),
    'notes.delete': async ({ id }) => (await db.delete('notes', id), p.emit('notes'), null),
    'chats.list': async () => newest(await db.all<any>('chats'), 'updatedAt') as any,
    'chats.save': async ({ chat }) => (await db.put('chats', chat as any), p.emit('chats'), null),
    'chats.delete': async ({ id }) => (await db.delete('chats', id), p.emit('chats'), null),

    'research.find': ({ query }) => findSources(query),
    'research.start': async ({ config }) => ({ id: await research.start(config) }),
    'research.list': () => research.list(),
    'research.get': ({ id }) => research.get(id),
    'research.cancel': async ({ id }) => (await research.cancel(id), null),
    'research.resume': async ({ id }) => (await research.resume(id), null),
    'research.delete': async ({ id }) => (await research.remove(id), null),
    'research.recheck': ({ id }) => p.hold(research.recheck(id)),

    'outline.create': (a) => p.hold(tasks.outline(a)),
    'outline.section': (a) => p.hold(tasks.outlineSection(a)),
    'outline.draft': (a) => p.hold(tasks.outlineDraft(a)),

    'gaze.status': () => p.gaze.status(),
    'gaze.start': (_, c) => p.gaze.start(c.fromPage ? c.tabId : undefined),
    'gaze.stop': () => p.gaze.stop(),
    'gaze.calibrate': (a) => p.gaze.calibrate(a),
    'gaze.hint': async (a) => (await p.gaze.hint(a), null),
    'gaze.forget': async () => (await p.gaze.forget(), null),
    'app.open': async ({ view }) => (await p.open(view), null)
  };

  const s: StreamHandlers = {
    'chat.ask': (a, c) => p.hold(tasks.chat(a, c)),
    'page.summarize': (a, c) => p.hold(tasks.summarize(a, c)),
    'page.explain': (a, c) => p.hold(tasks.explain(a, c))
  };
  return { handlers: h, streams: s, memory, research, ai, deviceChanged };
}

/** For images a page may not read itself (cross-origin canvas). */
async function fetchImage(src?: string): Promise<ImagePart | null> {
  if (!src || !/^(https?:|data:image\/)/.test(src)) return null;
  try {
    const r = await fetch(src, { credentials: 'omit', signal: AbortSignal.timeout(15_000) });
    const mime = (r.headers.get('content-type') || '').split(';')[0];
    if (!r.ok || !/^image\/(png|jpeg|webp|gif)$/.test(mime)) return null;
    const b = new Uint8Array(await r.arrayBuffer());
    if (b.length > 5_000_000) return null;
    let bin = '';
    for (let i = 0; i < b.length; i += 8192) bin += String.fromCharCode(...b.subarray(i, i + 8192));
    return { mediaType: mime, base64: btoa(bin) };
  } catch {
    return null;
  }
}

/** Methods content scripts may call: nothing that reveals keys or bulk-deletes. */
export const PAGE_METHODS = new Set<string>([
  'settings.public', 'settings.speed', 'settings.pace', 'page.summarize', 'page.explain', 'page.explainImage', 'page.suggest', 'page.visit', 'page.handoff',
  'memory.count', 'memory.recall', 'memory.add', 'memory.update', 'memory.delete', 'sessions.save', 'notes.save', 'chats.save',
  'gaze.status', 'gaze.start', 'gaze.stop', 'gaze.hint', 'device.status', 'device.download', 'device.cancel', 'device.use', 'app.open', 'chat.ask'
]);

export { defaultSettings };
