import { defineConfig } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const baseURL = 'http://127.0.0.1:' + (process.env.CLB_BROWSER_PORT || '5183');

export default defineConfig({
  testDir: './tests',
  testMatch: [
    'owner-ux-map.spec.ts',
    'owner-manager-p2.spec.ts',
    'owner-manager-calendar.spec.ts',
    'owner-manager-unknown.spec.ts',
    'owner-map-preview.spec.ts',
    'client-calendar.spec.ts',
    'client-booking-rules.spec.ts',
    'client-guest-booking-preview.spec.ts',
    'owner-setup.spec.ts',
    'owner-profile-access.spec.ts',
    'guest-cabinet-dist.spec.ts',
    'guest-catalogue.spec.ts',
    'guest-showcase-media.spec.ts',
    'financial-period-reports.spec.ts',
    'leader-desk.spec.ts',
    'management-analytics.spec.ts',
    'financial-shift.spec.ts',
    'entrance-cabinet.spec.ts',
    'guest-program-dist.spec.ts',
    'staff-notices.spec.ts',
    'staff-tasks.spec.ts',
    'channel-posts.spec.ts',
    'promo-collections.spec.ts',
    'manager-access.spec.ts',
    'managed-bot.spec.ts',
    'managed-bot-pilot.spec.ts',
  ],
  outputDir: join(tmpdir(), `clubs-owner-ux-${randomUUID()}`),
  use: {
    baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: {
    command: 'node tests/serve-onboarding-dist.mjs',
    url: baseURL + '/app?mode=client',
    reuseExistingServer: false,
  },
});
