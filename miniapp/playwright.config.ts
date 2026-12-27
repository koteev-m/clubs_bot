import { defineConfig } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default defineConfig({
  testDir: './tests',
  testIgnore: [
    'onboarding-integrated.spec.ts',
    'owner-manager-integrated.spec.ts',
    'owner-manager-p2.spec.ts',
    'owner-manager-calendar.spec.ts',
    'owner-manager-unknown.spec.ts',
    'onboarding-production.spec.ts',
    'managed-bot-joint.spec.ts',
    'club-bot-self.spec.ts',
    // These suites exercise the packaged entry with playwright.owner-ux.config.ts.
    'owner-ux-map.spec.ts',
    'owner-map-preview.spec.ts',
    'owner-setup.spec.ts',
    'guest-cabinet-dist.spec.ts',
    'guest-catalogue.spec.ts',
    'guest-showcase-media.spec.ts',
    'financial-period-reports.spec.ts',
    'leader-desk.spec.ts',
    'financial-shift.spec.ts',
    'managed-bot.spec.ts',
    'channel-posts.spec.ts',
    'promo-collections.spec.ts',
  ],
  outputDir: join(
    tmpdir(),
    `clubs-bot-playwright-${process.pid}-${randomUUID()}`,
  ),
  webServer: {
    command: 'node node_modules/vite/bin/vite.js',
    port: 5173,
    reuseExistingServer: true,
  },
});
