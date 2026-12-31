import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/studio-sync-fullstack.spec.ts',
  workers: 1,
  timeout: 60000,
  use: {
    baseURL: 'http://127.0.0.1:5295',
    browserName: 'chromium',
    launchOptions: {executablePath: '/usr/bin/google-chrome'},
  },
  webServer: {
    command:
      `${process.env.HOME}/.cache/guitarscribe-runtime/bin/python ../backend/scripts/serve_studio_sync_fixture.py --frontend dist --port 5295`,
    url: 'http://127.0.0.1:5295',
    reuseExistingServer: false,
    timeout: 120000,
  },
});
