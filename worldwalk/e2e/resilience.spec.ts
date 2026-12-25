import type { Page } from '@playwright/test';
import { expect, openPlace, pickBuilding, start, state, test } from './fixtures';

const loseContext = (page: Page, stage: string) => page.evaluate((id) => {
  for (const c of document.querySelectorAll<HTMLCanvasElement>(`[data-testid=${id}] canvas`)) {
    const gl = (c.getContext('webgl2') ?? c.getContext('webgl')) as WebGL2RenderingContext | null;
    const x = gl?.getExtension('WEBGL_lose_context');
    if (x) {
      x.loseContext();
      setTimeout(() => x.restoreContext(), 800);
      return true;
    }
  }
  return false;
}, stage);

test('without WebGL there is still a map, building details and a plan editor', async ({ page, network: _ }) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return /webgl/.test(kind) ? null : (real as (...a: unknown[]) => unknown).call(this, kind, ...rest);
    } as never;
  });
  await start(page, { map: 'auto', quality: 'auto' });
  expect(await state(page, (s) => [s.mapKind, s.quality.profile.name])).toEqual(['basic', 'low']);
  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await page.getByRole('button', { name: /Vauban/ }).click();
  await expect(page.getByRole('heading', { name: 'No 3D on this device' })).toBeVisible();
  if (await page.getByRole('region', { name: 'Projects' }).isVisible()) await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await pickBuilding(page);
  await page.getByRole('button', { name: 'Edit plan' }).click();
  await expect(page.getByTestId('plan-editor').locator('svg path, svg polygon').first()).toBeAttached();
});

test('the 3D view comes back after the graphics context is lost', async ({ page, network: _ }) => {
  await start(page);
  await openPlace(page, /Vauban/);
  const id = await pickBuilding(page);
  expect(await loseContext(page, 'scene-stage')).toBe(true);
  await expect(page.getByText('Graphics were interrupted').first()).toBeVisible();
  await expect(page.locator('[data-testid=scene-stage][data-state=ready]')).toBeVisible({ timeout: 40_000 });
  expect(await state(page, (s) => s.selectedId)).toBe(id);
});

test('the map comes back after the graphics context is lost', async ({ page, network: _ }) => {
  await start(page);
  expect(await loseContext(page, 'map-stage')).toBe(true);
  await expect(page.getByText(/Graphics were interrupted/)).toBeVisible();
  await expect(page.locator('[data-testid=map-stage][data-ready=true]')).toBeVisible({ timeout: 40_000 });
});

test('going offline is announced and stored places still open', async ({ page, context, network: _ }) => {
  await start(page);
  await openPlace(page, /Vauban/);
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await context.setOffline(true);
  await expect(page.getByText('No connection.')).toBeVisible();
  await page.evaluate(() => window.worldwalk.generatePoint([2.35, 48.85], 100));
  await expect(page.getByRole('alert')).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText('No connection.')).toBeHidden();
});

test('quality can be switched while running', async ({ page, network: _ }) => {
  await start(page);
  await openPlace(page, /Vauban/);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const quality = page.getByRole('group', { name: 'Quality' });
  for (const [label, name] of [['Balanced', 'balanced'], ['Low', 'low']]) {
    await quality.getByText(label).click();
    await expect.poll(() => state(page, (s) => s.quality.profile.name)).toBe(name);
    await expect(page.locator('[data-testid=scene-stage][data-state=ready]')).toBeAttached();
  }
});

test('nothing is drawn while the scene is still', async ({ page, network: _ }) => {
  await start(page);
  await openPlace(page, /Vauban/);
  await expect.poll(async () => {
    const count = () => page.evaluate(() => window.worldwalk.diagnostics().scene?.frames ?? -1);
    const a = await count();
    await page.waitForTimeout(700);
    return a >= 0 && (await count()) === a;
  }, { timeout: 30_000 }).toBe(true);
});
