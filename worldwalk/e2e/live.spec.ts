import { expect, start, state, test } from './fixtures';

/** Uses the real public services: npm run test:e2e:live. */
test('finds, selects and rebuilds a building from live open data', async ({ page }) => {
  test.setTimeout(180_000);
  await start(page, { map: 'flat' });
  await page.evaluate(() => window.worldwalk.goTo({ id: 'x', name: 'x', detail: '', kind: '', source: '', position: [13.3762, 52.5186] }));
  await expect.poll(() => state(page, (s) => s.layer.shown), { timeout: 90_000 }).toBeGreaterThan(5);
  await page.waitForTimeout(800);
  const at = await page.evaluate(() => window.worldwalk.project([13.3762, 52.5186])!);
  const box = (await page.getByTestId('map-stage').boundingBox())!;
  await page.mouse.click(box.x + at[0], box.y + at[1]);
  const open = page.getByRole('button', { name: 'Open in 3D' });
  await expect(open).toBeVisible({ timeout: 40_000 });
  await expect.poll(() => state(page, (s) => typeof s.selection?.elevation), { timeout: 40_000 }).toBe('number');
  await open.click();
  await expect(page.locator('[data-testid=scene-stage][data-state=ready]')).toBeVisible({ timeout: 90_000 });
  expect(await state(page, (s) => Object.keys(s.area!.specs).length)).toBeGreaterThan(3);
});
