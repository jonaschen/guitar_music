import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/studio-harmony-timing.spec.ts',
  workers: 1,
  outputDir: '../output/studio-harmony-timing-results',
});
