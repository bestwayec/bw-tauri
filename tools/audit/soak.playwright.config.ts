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
  // Own ports so the soak never shares a dev server with other runs, and a
  // bounded action timeout so a stuck page fails with evidence instead of hanging.
  use: {
    ...base.use,
    baseURL: 'http://127.0.0.1:1431',
    actionTimeout: 30_000,
    launchOptions: { ...base.use?.launchOptions, args: ['--enable-precise-memory-info'] },
  },
  webServer: [
    { command: 'npm run mock:server -- --port=3112', url: 'http://127.0.0.1:3112/v1/tests', reuseExistingServer: false },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 1431 --strictPort',
      url: 'http://127.0.0.1:1431',
      env: { VITE_API_URL: 'http://127.0.0.1:3112/v1' },
      reuseExistingServer: false,
    },
  ],
});
