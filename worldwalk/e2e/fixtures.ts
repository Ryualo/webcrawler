import { expect, test as base, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import type { AppController } from '../src/app/controller';
import type { GeoBuilding, LonLat } from '../src/core/types';

declare global {
  interface Window {
    worldwalk: AppController;
  }
}

const sample = (id: string) => JSON.parse(readFileSync(new URL(`../public/samples/${id}.json`, import.meta.url), 'utf8')) as { centre: LonLat; buildings: GeoBuilding[] };
export const FLATIRON: LonLat = [-73.98969, 40.74106];

/** Recorded New York data in the shape Overpass sends it. */
function overpassAnswer(query: string) {
  const [s, w, n, e] = /\(([-\d.]+),([-\d.]+),([-\d.]+),([-\d.]+)\)/.exec(query)!.slice(1).map(Number);
  if (query.includes('"indoor"')) return { elements: [] };
  const elements = sample('new-york-flatiron').buildings.flatMap((b, i) => {
    const o = b.footprint.outer;
    if (!o.some(([x, y]) => x >= w && x <= e && y >= s && y <= n)) return [];
    const a = b.attributes;
    const tags: Record<string, string> = { building: b.rawClass ?? 'yes' };
    if (b.name) tags.name = b.name;
    if (a.height) tags.height = String(a.height.value);
    if (a.levels) tags['building:levels'] = String(a.levels.value);
    return [{ type: 'way', id: i + 1, tags, geometry: [...o, o[0]].map(([lon, lat]) => ({ lon, lat })) }];
  });
  return { elements };
}

export interface Network {
  overpass: 'up' | 'down' | 'slow';
  search: 'up' | 'down';
  asked: string[];
  sent: string[];
}

export const test = base.extend<{ network: Network; problems: string[] }>({
  /** Nothing leaves the machine. Overture and terrain are unreachable, so every run also covers the fallback path. */
  network: async ({ page }, use) => {
    const network: Network = { overpass: 'up', search: 'up', asked: [], sent: [] };
    await page.route(/^https?:\/\/(?!localhost)/, async (route) => {
      const url = route.request().url();
      network.asked.push(url);
      network.sent.push(route.request().postData() ?? '');
      if (url.includes('photon') && network.search === 'up') {
        const hit = /flatiron/i.test(url);
        return route.fulfill({ json: { features: hit ? [{ geometry: { coordinates: FLATIRON }, properties: { name: 'Flatiron Building', city: 'New York', country: 'United States', osm_value: 'building' } }] : [] } });
      }
      if (/overpass/.test(url) && network.overpass !== 'down') {
        if (network.overpass === 'slow') await new Promise((r) => setTimeout(r, 8000));
        return route.fulfill({ json: overpassAnswer(decodeURIComponent(route.request().postData() ?? '')) }).catch(() => undefined);
      }
      return route.abort('connectionrefused');
    });
    await use(network);
  },
  /** Errors the app did not handle. Checked after every test. */
  problems: [async ({ page }, use) => {
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(String(e.stack ?? e)));
    await use(problems);
    expect(problems).toEqual([]);
  }, { auto: true }],
});
export { expect };

/** Starts the app. Low quality by default, because software graphics are slow. */
export async function start(page: Page, settings: Record<string, unknown> = {}) {
  await page.addInitScript((s) => localStorage.getItem('worldwalk.settings') ?? localStorage.setItem('worldwalk.settings', s), JSON.stringify({ quality: 'low', map: 'flat', ...settings }));
  await page.goto('/');
  await expect(page.locator('[data-testid=map-stage][data-ready=true]')).toBeVisible({ timeout: 40_000 });
}

export async function openPlace(page: Page, name: RegExp) {
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await page.getByRole('button', { name }).click();
  await expect(page.locator('[data-testid=scene-stage][data-state=ready]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.worldwalk.state.streaming.loading), { timeout: 40_000 }).toBe(0);
  if (await page.getByRole('region', { name: 'Projects' }).isVisible()) await page.getByRole('button', { name: 'Projects', exact: true }).click();
}

/** Clicks a building of a middling size in the 3D picture, wherever it stands on screen. */
export async function pickBuilding(page: Page): Promise<string> {
  const id = await page.evaluate(() => {
    const { area } = window.worldwalk.state;
    const fits = Object.values(area!.specs).filter((s) => s.floors.length >= 3 && s.floors.length <= 6 && s.areaM2 > 200 && s.areaM2 < 900 && s.minHeight === 0);
    const best = fits.sort((a, b) => b.areaM2 - a.areaM2)[0];
    window.worldwalk.selectInScene(best.id, true);
    return best.id;
  });
  await expect(page.getByRole('button', { name: 'Look inside' })).toBeVisible();
  return id;
}
export const state = <T>(page: Page, f: (s: AppController['state']) => T): Promise<T> => page.evaluate(`(${f.toString()})(window.worldwalk.state)`) as Promise<T>;
