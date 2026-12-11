import {defineConfig} from '@playwright/test';
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/spectrum-audio-loader.spec.ts',
  workers: 1,
  outputDir: '../output/spectrum-loader-test-results',
});
