import React from 'react';
import { createRoot } from 'react-dom/client';
import { HOST_ID } from '../page/extract';
import { inExtension, inExtensionPage } from '../core/rpc';
import css from '../ui/ui.css?inline';
import { Companion } from './controller';
import { View } from './View';

declare const __SPIDAR_TEST__: boolean | undefined;

/**
 * Puts the companion on a page. The shadow tree is closed because it can show
 * memory from other sites, which the page's own scripts must not read.
 */
export async function mountCompanion(root: () => HTMLElement | null = () => null) {
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'all:initial;position:fixed;width:0;height:0;top:0;left:0;z-index:2147483000';
  const shadow = host.attachShadow({ mode: (typeof __SPIDAR_TEST__ !== 'undefined' && __SPIDAR_TEST__) || !inExtension() || inExtensionPage() ? 'open' : 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  shadow.adoptedStyleSheets = [sheet];
  const spider = document.createElement('div'), ui = document.createElement('div');
  spider.className = 'layer';
  ui.className = 'layer s';
  shadow.append(spider, ui);
  document.documentElement.append(host);
  const c = new Companion({ layer: spider, host, root, panels: () => [...ui.querySelectorAll('.panel, .hud, .pace, .cam')].map((e) => e.getBoundingClientRect()) });
  const react = createRoot(ui);
  react.render(<View c={c} />);
  try {
    await c.start();
  } catch (e) {
    react.unmount();
    host.remove();
    throw e;
  }
  return { c, unmount: () => (c.destroy(), react.unmount(), host.remove()) };
}

/** Page fonts are shared across shadow trees, so register once from bytes. */
export function loadFonts(sans: Uint8Array | string, mono: Uint8Array | string) {
  if ([...document.fonts].some((f) => /Spidar Sans/.test(f.family))) return;
  for (const [name, src, weight] of [['Spidar Sans', sans, '400 700'], ['Spidar Mono', mono, '100 800']] as const) {
    const f = new FontFace(name, typeof src === 'string' ? `url(${src})` : (src as any), { weight });
    document.fonts.add(f);
    f.load().catch(() => undefined);
  }
}
