/** The extension manifest. Every permission has a reason. */
export const manifest = (version) => ({
  manifest_version: 3,
  name: 'SPIDAR - reading companion and memory',
  short_name: 'SPIDAR',
  version,
  description: 'A spider that reads pages with you: summaries, explanations, sourced memory, research, and optional on-device attention tracking.',
  minimum_chrome_version: '116',
  permissions: [
    'storage', // settings and keys
    'unlimitedStorage', // memory, research and page fingerprints
    'activeTab',
    'scripting', // start on tabs that were open before installation
    'tabs', // find the active tab for popup actions
    'offscreen', // camera and on-device models, which a service worker cannot host
    'alarms' // resume research after the service worker was stopped
  ],
  host_permissions: ['<all_urls>'], // the companion on any page, research, and your AI provider
  background: { service_worker: 'background.js' },
  action: { default_title: 'SPIDAR', default_popup: 'popup.html', default_icon: { 32: 'icons/32.png' } },
  icons: { 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' },
  options_ui: { page: 'options.html', open_in_tab: true },
  commands: { toggle: { suggested_key: { default: 'Alt+S' }, description: 'Open or close the SPIDAR panel' }, scroll: { suggested_key: { default: 'Alt+A' }, description: 'Start or stop auto-scroll' } },
  content_scripts: [{ matches: ['<all_urls>'], js: ['content.js'], run_at: 'document_idle' }],
  content_security_policy: { extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'none'" },
  // Lets the on-device model use several processor cores.
  cross_origin_embedder_policy: { value: 'require-corp' },
  cross_origin_opener_policy: { value: 'same-origin' }
});
