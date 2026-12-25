import { expect, FLATIRON, start, state, test } from './fixtures';

const centre = async (page: import('@playwright/test').Page) => {
  const box = (await page.getByTestId('map-stage').boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

for (const map of ['globe', 'flat', 'basic'] as const) {
  test(`${map}: moves, zooms and shows coordinates and scale`, async ({ page, network: _ }) => {
    await start(page, { map });
    expect(await state(page, (s) => s.mapKind)).toBe(map);
    const coordinates = page.getByTestId('coordinates');
    await expect(coordinates).toHaveText(/\d+\.\d+° [NS]/);
    const before = await state(page, (s) => s.map!);
    const { x, y } = await centre(page);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 120, y + 10, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => Math.abs((await state(page, (s) => s.map!.centre[0])) - before.centre[0])).toBeGreaterThan(1);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(() => state(page, (s) => s.map!.metresPerPixel)).toBeLessThan(before.metresPerPixel * 0.8);
  });
}

for (const map of ['globe', 'flat'] as const) {
  test(`${map}: search, fly there, pick the building, rebuild it in 3D`, async ({ page, network }) => {
    test.skip(map === 'globe' && test.info().project.name !== 'desktop', 'One globe journey is enough for software graphics.');
    await start(page, { map });
    const search = page.getByRole('combobox', { name: 'Search for a place' });
    await search.fill('Flatiron Building');
    await page.getByRole('option', { name: /Flatiron Building/ }).click();
    await expect.poll(() => state(page, (s) => s.map!.metresPerPixel), { timeout: 40_000 }).toBeLessThan(2);
    await expect.poll(() => state(page, (s) => s.layer.shown), { timeout: 40_000 }).toBeGreaterThan(10);
    await page.waitForTimeout(500);
    const at = await page.evaluate((p) => window.worldwalk.project(p as [number, number]), FLATIRON);
    const box = (await page.getByTestId('map-stage').boundingBox())!;
    await page.mouse.click(box.x + at![0], box.y + at![1]);

    const panel = page.getByRole('region', { name: 'Flatiron Building' });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(/\d of 6 details recorded/);
    await expect(panel).toContainText('Recorded');
    await panel.getByRole('button', { name: 'Open in 3D' }).click();
    await expect(page.locator('[data-testid=scene-stage][data-state=ready]')).toBeVisible({ timeout: 40_000 });
    const area = await state(page, (s) => ({ n: Object.keys(s.area!.specs).length, provider: s.area!.source.provider, selected: s.area!.specs[s.selectedId!]?.name }));
    expect(area.n).toBeGreaterThan(5);
    expect(area.provider).toMatch(/OpenStreetMap/);
    expect(area.selected).toBe('Flatiron Building');
    await expect(page.getByText(/did not answer, so this uses/)).toBeVisible();
    expect(network.asked.some((u) => u.includes('google'))).toBe(false);

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await expect(page.getByTestId('map-stage')).toBeVisible();
  });
}

test('draws a rectangle and rebuilds what is inside', async ({ page, network: _ }) => {
  await start(page);
  await page.evaluate((p) => window.worldwalk.goTo({ id: 'x', name: 'x', detail: '', kind: '', source: '', position: p as [number, number] }), FLATIRON);
  await expect.poll(() => state(page, (s) => s.map!.metresPerPixel), { timeout: 40_000 }).toBeLessThan(2);
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Select an area' }).click();
  const { x, y } = await centre(page);
  await page.mouse.move(x - 110, y - 90);
  await page.mouse.down();
  await page.mouse.move(x + 110, y + 90, { steps: 6 });
  await page.mouse.up();
  const panel = page.getByRole('region', { name: 'Selected area' });
  await expect(panel).toContainText(/\d+ m × \d+ m/);
  await panel.getByRole('button', { name: 'Rebuild in 3D' }).click();
  await expect(page.locator('[data-testid=scene-stage][data-state=ready]')).toBeVisible({ timeout: 40_000 });
  expect(await state(page, (s) => Object.keys(s.area!.specs).length)).toBeGreaterThan(3);
});

test('search still finds cities when the search services are down', async ({ page, network }) => {
  network.search = 'down';
  await start(page);
  await page.getByRole('combobox', { name: 'Search for a place' }).fill('Lisbon');
  await expect(page.getByText(/Online search did not answer/)).toBeVisible();
  await page.getByRole('option', { name: /Lisbon/ }).first().click();
  await expect.poll(async () => Math.round((await state(page, (s) => s.map!.centre))[0]), { timeout: 40_000 }).toBe(-9);
});

test('explains a failure of every building source and recovers on retry', async ({ page, network }) => {
  network.overpass = 'down';
  await start(page);
  const go = page.evaluate((p) => window.worldwalk.generatePoint(p as [number, number], 110), FLATIRON);
  await go;
  const alert = page.getByRole('alert');
  await expect(alert).toBeVisible();
  network.overpass = 'up';
  await alert.getByRole('button', { name: /try again/i }).click();
  await expect(page.locator('[data-testid=scene-stage][data-state=ready]')).toBeVisible({ timeout: 40_000 });
});

test('a slow request can be cancelled', async ({ page, network }) => {
  network.overpass = 'slow';
  await start(page);
  void page.evaluate((p) => void window.worldwalk.generatePoint(p as [number, number], 110), FLATIRON);
  await expect(page.getByTestId('task')).toBeVisible();
  await page.getByTestId('task').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('task')).toBeHidden();
  await expect(page.getByRole('alert')).toBeHidden();
  expect(await state(page, (s) => s.view)).toBe('map');
});
