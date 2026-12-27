import {defineConfig,devices} from '@playwright/test';
const baseURL='http://127.0.0.1:4196';
export default defineConfig({testDir:'./e2e',outputDir:'../output/webkit-test-results',workers:1,timeout:45000,
 use:{baseURL,browserName:'webkit',trace:'retain-on-failure'},
 webServer:{command:'npm run dev -- --host 127.0.0.1 --port 4196 --strictPort',url:baseURL,reuseExistingServer:false,
 env:{VITE_ARCHIVED_MELODY:'false',GUITARSCRIBE_API_TARGET:'http://127.0.0.1:5299'}},
 projects:[{name:'phone-webkit',testMatch:'**/mobile-demo.spec.ts',use:{...devices['iPhone 13']}},
  // Lyric and melody entry are used on a phone: typing, replaying and tapping must work there too.
  {name:'bar-entry-webkit',testMatch:'**/chord-product.spec.ts',grep:/PBI-1[23]a|PBI-13[bcde]|PBI-14[ab]/,use:{...devices['iPhone 13']}},
  // The shared way out to the speakers is made of parts every browser builds itself.
  {name:'loudness-webkit',testMatch:'**/loudness.spec.ts',grep:/shared output/},
  {name:'practice-webkit',testMatch:'**/section-chords.spec.ts'}]});
