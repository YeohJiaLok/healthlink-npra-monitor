import { defineConfig } from '@playwright/test';

// Runs the real API and production web build together, against a throwaway database.
export default defineConfig({
  testDir: 'e2e', workers: 4, fullyParallel: true, timeout: 30_000, reporter: 'list',
  use: { actionTimeout: 6000, baseURL: 'http://localhost:4399', viewport: { width: 1500, height: 1049 }, screenshot: 'only-on-failure' },
  webServer: {
    command: 'node ../api/src/server.ts', url: 'http://localhost:4399/health', reuseExistingServer: false,
    env: { PORT: '4399', HOST: 'localhost', DB_PATH: ':memory:', ALLOWED_ORIGINS: 'http://localhost:4399', LOG_LEVEL: 'warn' },
  },
});
