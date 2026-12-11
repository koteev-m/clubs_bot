import config from './playwright.managed-joint.config';
import { defineConfig } from '@playwright/test';

export default defineConfig({
  ...config,
  testMatch: 'managed-bot-pilot-integrated.spec.ts',
  workers: 1,
  use: { ...config.use, actionTimeout: 10_000 },
  timeout: 120_000,
});
