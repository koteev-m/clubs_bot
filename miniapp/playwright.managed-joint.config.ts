import { defineConfig } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default defineConfig({
  testDir: './tests',
  testMatch: 'managed-bot-joint.spec.ts',
  outputDir: join(tmpdir(), 'clb-managed-joint-playwright-' + randomUUID()),
  timeout: 90_000,
  workers: 2,
  use: {
    baseURL: 'http://127.0.0.1:54865',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    acceptDownloads: true,
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
