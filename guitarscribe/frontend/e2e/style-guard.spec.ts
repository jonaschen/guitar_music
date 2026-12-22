import {readFileSync, readdirSync} from 'node:fs';
import {test, expect} from '@playwright/test';

// PBI-12c: the design notes ask for few text sizes and colours. These limits are today's counts and may only go
// down: reuse an existing size or colour (or a variable) instead of adding one, and lower the limit after a clean-up.
const LIMITS={fontSizes:50,colours:140};
test('PBI-12c stylesheets add no new text sizes or colours',()=>{
  const dir=new URL('../src/',import.meta.url);
  const css=readdirSync(dir).filter(name=>name.endsWith('.css')).map(name=>readFileSync(new URL(name,dir),'utf8')).join('\n');
  const distinct=(pattern:RegExp)=>[...new Set([...css.matchAll(pattern)].map(m=>m[1].trim().toLowerCase()))].sort();
  const sizes=distinct(/font-size:\s*([^;}]+)/g),colours=distinct(/(#[0-9a-f]{3,8})\b/gi);
  expect(sizes.length,`text sizes: ${sizes.join(' | ')}`).toBeLessThanOrEqual(LIMITS.fontSizes);
  expect(colours.length,`colours: ${colours.join(' ')}`).toBeLessThanOrEqual(LIMITS.colours);
});
