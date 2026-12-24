import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'], environment: 'node' } },
      { test: { name: 'network', include: ['tests/network/**/*.test.ts'], environment: 'node', globalSetup: 'tests/network/worker.ts', testTimeout: 60_000, hookTimeout: 60_000 } },
    ],
  },
});
