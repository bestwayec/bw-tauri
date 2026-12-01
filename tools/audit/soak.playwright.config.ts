// Long-running exam soak (not part of `npm run test:e2e`):
//   SOAK_MINUTES=60 npx playwright test --config tools/audit/soak.playwright.config.ts
import base from '../../playwright.config';
import { defineConfig } from '@playwright/test';

const minutes = Number(process.env.SOAK_MINUTES || 10);
export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: process.env.SOAK_SPEC || 'exam-soak.spec.ts',
  timeout: (minutes + 5) * 60_000,
  use: { ...base.use, launchOptions: { ...base.use?.launchOptions, args: ['--enable-precise-memory-info'] } },
});
