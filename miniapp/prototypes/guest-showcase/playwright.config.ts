import { defineConfig } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default defineConfig({
  testDir: '.',
  outputDir: mkdtempSync(join(tmpdir(), 'cb1-guest-showcase-')),
  use: {
    baseURL: 'http://127.0.0.1:5171',
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 1,
    locale: 'ru-RU',
  },
});
