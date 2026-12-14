import config from './playwright.managed-joint.config';
import { defineConfig } from '@playwright/test';

const proxy = process.env.CLB_LOCAL_CADDY === '1';
export default defineConfig({ ...config,
  use: { ...config.use, ...(proxy ? { baseURL: 'https://127.0.0.1:54866', ignoreHTTPSErrors: true } : {}) }, testMatch: 'club-bot-self.spec.ts', workers: 1, timeout: 90000 });
