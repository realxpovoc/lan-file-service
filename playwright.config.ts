import { defineConfig } from '@playwright/test';
import { accessKey } from './tests/fixtures.js';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  use: {
    baseURL: 'http://127.0.0.1:3101',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node tests/e2e-server.mjs',
    url: 'http://127.0.0.1:3101/health',
    reuseExistingServer: false,
    env: { API_KEY: accessKey },
    timeout: 30000,
  },
});
