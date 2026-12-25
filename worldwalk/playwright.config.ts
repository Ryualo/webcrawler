import { defineConfig, devices } from '@playwright/test';

/**
 * Runs the production build in Chromium with software graphics. The tablet and mobile
 * projects emulate screen size, touch and pixel ratio; they are not real devices.
 */
const PORT = 4174;
const live = !!process.env.WORLDWALK_LIVE;
const args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const proxy = live && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const { defaultBrowserType: _a, ...tablet } = devices['iPad (gen 7)'];
const { defaultBrowserType: _b, ...mobile } = devices['iPhone 14'];

export default defineConfig({
  testDir: 'e2e',
  testMatch: live ? 'live.spec.ts' : /^(?!.*live).*\.spec\.ts$/,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, browserName: 'chromium', trace: 'off', serviceWorkers: 'block', launchOptions: { args, proxy } },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    // Software graphics cannot fill retina screens at a usable rate.
    { name: 'tablet', use: { ...tablet, deviceScaleFactor: 1 } },
    { name: 'mobile', use: { ...mobile, deviceScaleFactor: 1 } },
  ],
  webServer: { command: `npx vite preview --port ${PORT} --strictPort`, port: PORT, reuseExistingServer: !process.env.CI },
});
