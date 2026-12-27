import {defineConfig,devices} from '@playwright/test';

// PBI-16a: walk the built app with private copies of real songs before a release. Run
// `infra/on_demand/real_walk.py prepare` and `npm run build` first. Local only: no private song reaches CI.
const webkit=process.env.GUITARSCRIBE_WALK_WEBKIT==='1',launchOptions={executablePath:process.env.GUITARSCRIBE_CHROME??'/usr/bin/google-chrome'};
const python=process.env.GUITARSCRIBE_TEST_PYTHON??'python3',baseURL='http://127.0.0.1:4199';
export default defineConfig({testDir:'./real-walk',outputDir:'../output/real-walk/run/results',workers:1,timeout:240000,retries:0,
 use:{baseURL,actionTimeout:15000,trace:'off'},
 webServer:{command:`"${python}" ../infra/on_demand/real_walk.py serve --port 4199`,url:baseURL,reuseExistingServer:false,timeout:90000},
 projects:[
  // Phone size and touch. WebKit is Safari's engine family, but needs libnice10 on this computer; neither is a real phone.
  {name:'phone',use:{...devices['iPhone 13'],...(webkit?{}:{browserName:'chromium',launchOptions})}},
  {name:'desktop',use:{browserName:'chromium',viewport:{width:1280,height:900},launchOptions}}]});
