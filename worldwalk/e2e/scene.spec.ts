import { expect, openPlace, pickBuilding, start, state, test } from './fixtures';

test('opens a building, looks inside, changes floors, walks and leaves', async ({ page, network: _ }) => {
  await start(page);
  await openPlace(page, /Vauban/);
  await pickBuilding(page);
  await page.getByRole('button', { name: 'Look inside' }).click();
  await expect(page.getByText('Simulated interior').first()).toBeVisible();
  const stepper = page.getByRole('group', { name: 'Floor', exact: true });
  await expect(stepper).toContainText('Ground floor');
  await stepper.getByRole('button', { name: 'Floor above' }).click();
  expect(await state(page, (s) => s.cut)).toBe(1);

  await page.getByRole('button', { name: 'Walk in' }).click();
  const hud = page.getByTestId('walk-hud');
  await expect(hud).toBeVisible();
  await expect.poll(() => state(page, (s) => s.walk?.position)).toBeTruthy();
  const before = await state(page, (s) => s.walk!.position);
  if (test.info().project.name === 'desktop') {
    await page.keyboard.down('w');
    await page.waitForTimeout(1500);
    await page.keyboard.up('w');
  } else {
    const b = (await page.getByTestId('joystick').boundingBox())!;
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 40, { steps: 4 });
    await page.waitForTimeout(1500);
    await page.mouse.up();
  }
  await expect.poll(async () => {
    const p = await state(page, (s) => s.walk!.position);
    return Math.hypot((p[0] - before[0]) * 74_000, (p[1] - before[1]) * 111_000);
  }).toBeGreaterThan(0.5);
  // Doors open as you approach, so walking straight on ends indoors.
  if (!(await state(page, (s) => s.walk!.inside))) await page.evaluate(() => window.worldwalk.walkIn(window.worldwalk.state.openId!, 'inside', 0));
  await expect(hud.getByText('Simulated').first()).toBeVisible();
  await hud.getByRole('navigation', { name: 'Floors' }).getByRole('button', { name: /2/ }).click();
  await expect.poll(() => state(page, (s) => s.walk!.floor)).toBe(2);
  if (test.info().project.name === 'desktop') {
    await page.keyboard.press('[');
    await expect.poll(() => state(page, (s) => s.walk!.floor)).toBe(1);
  }
  await hud.getByRole('button', { name: 'Leave the building' }).click();
  await expect.poll(() => state(page, (s) => s.walk!.inside)).toBe(false);
  await hud.getByRole('button', { name: 'Back to the map' }).click();
  await expect(page.getByTestId('map-stage')).toBeVisible();
});

test('buildings can be picked by clicking them', async ({ page, network: _ }) => {
  await start(page);
  await openPlace(page, /Jordaan/);
  const box = (await page.getByTestId('scene-stage').boundingBox())!;
  for (const [fx, fy] of [[0.45, 0.45], [0.5, 0.4], [0.4, 0.5], [0.55, 0.35], [0.35, 0.4], [0.5, 0.3]]) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await page.waitForTimeout(500);
    if (await state(page, (s) => s.selectedId)) break;
  }
  expect(await state(page, (s) => s.selectedId)).toBeTruthy();
});

test('an edited project survives a reload and travels as a file', async ({ page, network: _ }) => {
  await start(page);
  await openPlace(page, /Vauban/);
  const id = await pickBuilding(page);
  await page.getByRole('button', { name: 'Edit plan' }).click();
  await expect(page.getByTestId('plan-editor')).toBeVisible();
  await page.getByRole('button', { name: 'New rooms' }).click();
  const height = page.getByLabel(/Floor height/);
  const rooms = () => page.evaluate((b) => JSON.stringify(window.worldwalk.state.interiors[b].floors[0].cells), id);
  const drawn = await rooms();
  await height.fill('3.55');
  await height.press('Enter');
  await expect.poll(() => page.evaluate((b) => window.worldwalk.state.area!.specs[b].floors[0].height, id)).toBeCloseTo(3.55, 2);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => page.evaluate((b) => window.worldwalk.state.area!.specs[b].floors[0].height, id)).not.toBeCloseTo(3.55, 2);
  expect(await rooms()).toBe(drawn);
  await page.getByRole('button', { name: 'Redo' }).click();
  await page.getByRole('button', { name: 'Close the plan' }).click();

  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Projects' });
  await panel.getByLabel('Name').fill('My street');
  await panel.getByRole('button', { name: 'Save project' }).click();
  await expect(panel.getByText('Saved in this browser. Later')).toBeVisible();
  const cells = () => page.evaluate((b) => JSON.stringify(window.worldwalk.state.interiors[b].floors[0].cells), id);
  const saved = await cells();
  const [file] = await Promise.all([page.waitForEvent('download'), panel.getByRole('button', { name: 'Save as file' }).click()]);
  const path = await file.path();

  await page.reload();
  await expect(page.locator('[data-testid=map-stage][data-ready=true]')).toBeVisible({ timeout: 40_000 });
  await openPlace(page, /^My street/);
  expect(await cells()).toBe(saved);
  expect(await page.evaluate((b) => window.worldwalk.state.area!.specs[b].floors[0].height, id)).toBeCloseTo(3.55, 2);

  await page.getByRole('button', { name: 'Projects', exact: true }).click();
  await page.getByRole('button', { name: 'Delete My street' }).click();
  await page.getByRole('button', { name: 'Delete project' }).click();
  await expect(page.getByText('Nothing saved yet.')).toBeVisible();
  await page.locator('input[type=file][accept*=zip]').setInputFiles(path);
  await expect.poll(cells).toBe(saved);
});

test('exports a building as GLB with every floor', async ({ page, network: _ }) => {
  await start(page);
  await openPlace(page, /Vauban/);
  await pickBuilding(page);
  await page.getByRole('button', { name: 'Look inside' }).click();
  await page.getByRole('button', { name: 'Export this building' }).click();
  await expect(page.getByRole('dialog')).toContainText('interior is simulated');
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByRole('button', { name: 'Export GLB' }).last().click()]);
  expect(file.suggestedFilename()).toMatch(/\.glb$/);
  const { readFileSync } = await import('node:fs');
  const bytes = readFileSync(await file.path());
  expect(bytes.subarray(0, 4).toString()).toBe('glTF');
  const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString());
  expect(json.meshes.length).toBeGreaterThan(5);
  expect(JSON.stringify(json)).toContain('do not represent the real interior');
});

test('uploads stay private until they pass review', async ({ page, network }) => {
  await start(page);
  await openPlace(page, /Vauban/);
  await pickBuilding(page);
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    c.getContext('2d')!.fillRect(8, 8, 40, 40);
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.getByTestId('library-file').setInputFiles({ name: 'plan.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect.poll(() => state(page, (s) => s.contributions.map((c) => c.review.state))).toEqual(['private']);
  // The only thing ever sent out is a map query.
  expect(network.sent.filter((b) => b && !b.startsWith('data=%5Bout%3Ajson%5D'))).toEqual([]);
  expect(network.asked.join()).not.toContain('plan');
});

test('touch: one finger looks around, two fingers zoom, the stick walks at the same time', async ({ page, context, network: _ }) => {
  test.skip(test.info().project.name === 'desktop', 'Touch screens only.');
  await start(page);
  await openPlace(page, /Vauban/);
  const id = await pickBuilding(page);
  await page.evaluate((b) => window.worldwalk.walkIn(b, 'inside', 0), id);
  await expect(page.getByTestId('joystick')).toBeVisible();
  const cdp = await context.newCDPSession(page);
  type P = { x: number; y: number; id: number };
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: P[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const nav = () => page.evaluate(() => {
    const { yaw, zoom, body } = (window.worldwalk as unknown as { scene: { nav: { yaw: number; zoom: number; body: { x: number; y: number } } } }).scene.nav;
    return { yaw, zoom, x: body.x, y: body.y };
  });
  const { width, height } = page.viewportSize()!;
  const [cx, cy] = [width * 0.6, height * 0.4];
  const a = await nav();
  await send('touchStart', [{ x: cx, y: cy, id: 1 }]);
  for (let i = 1; i <= 6; i++) await send('touchMove', [{ x: cx - i * 12, y: cy, id: 1 }]);
  await send('touchEnd', []);
  await expect.poll(async () => Math.abs((await nav()).yaw - a.yaw)).toBeGreaterThan(0.1);

  await send('touchStart', [{ x: cx - 20, y: cy, id: 1 }, { x: cx + 20, y: cy, id: 2 }]);
  for (let i = 1; i <= 6; i++) await send('touchMove', [{ x: cx - 20 - i * 10, y: cy, id: 1 }, { x: cx + 20 + i * 10, y: cy, id: 2 }]);
  await send('touchEnd', []);
  await expect.poll(async () => (await nav()).zoom).toBeLessThan(0.9);

  const s = (await page.getByTestId('joystick').boundingBox())!;
  const stick = { x: s.x + s.width / 2, y: s.y + s.height / 2, id: 1 };
  const b = await nav();
  await send('touchStart', [stick]);
  await send('touchMove', [{ ...stick, y: stick.y - 40 }]);
  await send('touchStart', [{ ...stick, y: stick.y - 40 }, { x: cx, y: cy, id: 2 }]);
  for (let i = 1; i <= 10; i++) {
    await send('touchMove', [{ ...stick, y: stick.y - 40 }, { x: cx - i * 6, y: cy, id: 2 }]);
    await page.waitForTimeout(80);
  }
  await send('touchEnd', []);
  const c = await nav();
  expect(Math.hypot(c.x - b.x, c.y - b.y)).toBeGreaterThan(0.2);
  expect(Math.abs(c.yaw - b.yaw)).toBeGreaterThan(0.05);
});
