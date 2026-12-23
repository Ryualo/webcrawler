/** Runs on every page. Starts light: no page is read until the reader asks. */
import sans from '@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2';
import mono from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2';
import { loadFonts, mountCompanion } from './companion/mount';
import { inExtension } from './core/rpc';

declare const chrome: any;

/** v2 copied keys and memory into every visited site's storage. Remove them. */
function removeLeakedCopies() {
  try {
    for (const k of ['spidar_api_config_v2_5', 'spidar_provider_configs_v2_7', 'spidar_provider_profiles_v2_7', 'spidar_neural_vault_v2_5', 'spidar_neural_memory_v2_6', 'spidar_neural_memory_v2_5', 'spidar_memory_v2_5', 'spidar_active_tab_context_v2_7']) localStorage.removeItem(k);
  } catch {
    /* storage is blocked on this page */
  }
}

async function main() {
  const w = globalThis as any;
  if (w.__spidar || window.top !== window || !document.body || !/html/i.test(document.contentType)) return;
  w.__spidar = true;
  removeLeakedCopies();
  loadFonts(sans, mono);
  const { c, unmount } = await mountCompanion();

  chrome.runtime.onMessage.addListener((m: any, _s: any, reply: any) => {
    const f: Record<string, () => any> = {
      ping: () => true,
      read: () => void c.read('page'),
      visible: () => void c.read('visible'),
      open: () => c.open(m.data),
      toggle: () => (c.state.panel ? c.close() : c.open()),
      follow: () => c.toggleFollow(),
      scroll: () => c.toggleScroll(),
      heat: () => c.showSession(m.data),
      outline: () => void c.handoff('outline'),
      state: () => ({ title: document.title, url: location.href, busy: Boolean(c.state.crawl || c.state.busy), follow: c.state.follow, scrolling: Boolean(c.state.scroll), reading: c.readingTotal })
    };
    const run = m?.spidarCommand && f[m.spidarCommand];
    if (!run) return false;
    reply(run() ?? true);
    return false;
  });

  // After an update this copy is orphaned; step aside for the new one.
  const t = setInterval(() => {
    if (inExtension()) return;
    clearInterval(t);
    unmount();
    w.__spidar = false;
  }, 5000);
}
main().catch((e) => {
  (globalThis as any).__spidar = false;
  console.debug('[SPIDAR]', e?.message || e);
});
