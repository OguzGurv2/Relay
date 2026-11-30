import { defineConfig, devices } from '@playwright/test';

const origin = 'http://127.0.0.1:4173';

export default defineConfig({
  testDir: './tests/browser',
  use: { ...devices['Desktop Chrome'], baseURL: origin, trace: 'retain-on-failure' },
  webServer: {
    command: 'npm run demo:build && npm run demo:preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: origin,
    timeout: 30_000,
  },
});
