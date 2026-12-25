import type { Page } from '@playwright/test';
import { expect, openPlace, pickBuilding, start, test } from './fixtures';

const fits = async (page: Page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const cut = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('button, input, select')].filter((e) => {
    const r = e.getBoundingClientRect();
    return e.checkVisibility() && r.width > 0 && (r.left < -1 || r.right > innerWidth + 1) && !e.closest('.plan, [class*=scroll], .choices, .panel');
  }).map((e) => e.getAttribute('aria-label') ?? e.textContent));
  expect(cut).toEqual([]);
};
const expected = { desktop: ['desktop', 'rail-labelled', 'side'], tablet: ['tablet', 'rail', 'sheet'], mobile: ['mobile', 'bottom', 'sheet'] } as const;

test('each kind of device has its own arrangement', async ({ page, network: _ }) => {
  const [kind, nav, panels] = expected[test.info().project.name as keyof typeof expected];
  await start(page);
  const app = page.locator('.app');
  await expect(app).toHaveAttribute('data-layout', kind);
  await expect(app).toHaveAttribute('data-nav', nav);
  await expect(app).toHaveAttribute('data-panels', panels);
  const { width, height } = page.viewportSize()!;
  const b = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())!;
  if (kind === 'mobile') expect(b.y + b.height).toBeGreaterThan(height - 60);
  else expect(b.x).toBeLessThan(40);
  for (const name of ['Layers', 'Projects', 'Library', 'Settings', 'Reading it']) {
    await page.getByRole('button', { name, exact: true }).click();
    await page.waitForTimeout(300);
    await fits(page);
  }
  if (kind !== 'desktop') {
    const small = await page.evaluate(() => [...document.querySelectorAll('nav button, .icon-btn')].filter((e) => (e as HTMLElement).checkVisibility() && e.getBoundingClientRect().height < 40).length);
    expect(small).toBe(0);
  }
  void width;
});

test('turning the device keeps the work open', async ({ page, network: _ }) => {
  await start(page);
  await openPlace(page, /Vauban/);
  await pickBuilding(page);
  const { width, height } = page.viewportSize()!;
  await page.setViewportSize({ width: height, height: width });
  await expect(page.getByRole('button', { name: 'Look inside' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const c = document.querySelector('[data-testid=scene-stage] canvas')!.getBoundingClientRect();
    const s = document.querySelector('[data-testid=scene-stage]')!.getBoundingClientRect();
    return Math.abs(c.width - s.width) + Math.abs(c.height - s.height);
  })).toBeLessThan(2);
  await fits(page);
  await page.evaluate(() => window.worldwalk.walkIn(window.worldwalk.state.selectedId!, 'inside', 1));
  await expect(page.getByTestId('walk-hud')).toBeVisible();
  await fits(page);
});
