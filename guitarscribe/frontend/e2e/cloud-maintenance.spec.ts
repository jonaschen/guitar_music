import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';
test('cloud backup summary distinguishes pending edits and failure from saved progress',async({page})=>{
 let backup:any={state:'pending',last_success_at:1795212000,snapshot_at:1795211900};
 await page.route('http://cloud.test/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><title>Fixture</title><main>練習稿已保存</main>'});
  if(path==='/cloud/status')return route.fulfill({json:{state:'running',stop_at:Date.now()/1000+3600}});
  if(path==='/backend/cloud/library')return route.fulfill({json:{songs:[]}});
  if(path==='/backend/cloud/maintenance')return route.fulfill({json:{backup,disk_low:false}});
  return route.fulfill({json:{ok:true}});
 });
 await page.goto('http://cloud.test/');
 await page.addScriptTag({path:fileURLToPath(new URL('../../infra/on_demand/cloud_toolbar.js',import.meta.url))});
 await expect(page.getByLabel('雲端備份狀態')).toContainText('新修改等待備份');
 await page.getByText('保存與備份',{exact:true}).click();
 await expect(page.getByText('最近完成備份：',{exact:false})).toBeVisible();
 backup={...backup,state:'failed'};await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await expect(page.getByLabel('雲端備份狀態')).toContainText('備份失敗');
 await expect(page.getByText('練習稿已保存',{exact:true})).toBeVisible();
 backup={...backup,state:'complete'};await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await expect(page.getByLabel('雲端備份狀態')).toHaveText('已完成備份');
 await page.setViewportSize({width:390,height:844});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

// OPS-BK3: the backup before the rest takes about two minutes, and the page asks for the state every minute meanwhile.
async function restSetup(page:any){
 const cloud={state:'running',stops:0,answer:null as null|((r:any)=>void),dialogs:0};
 await page.clock.install({time:new Date('2026-12-22T12:49:30Z')});page.on('dialog',(d:any)=>{cloud.dialogs++;void d.accept();});
 await page.route('http://cloud.test/**',async (route:any)=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><title>Fixture</title><main>練習稿已保存</main>'});
  if(path==='/cloud/status')return route.fulfill({json:{state:cloud.state,stop_at:Date.parse('2026-12-22T14:00:00Z')/1000}});
  if(path==='/cloud/csrf')return route.fulfill({json:{csrf_token:'t'}});
  if(path==='/cloud/stop'){cloud.stops++;const reply=await new Promise<any>(done=>{cloud.answer=done;});return route.fulfill(reply);}
  if(path==='/backend/cloud/library')return route.fulfill({json:{songs:[]}});
  if(path==='/backend/cloud/maintenance')return route.fulfill({json:{backup:{state:'running'},disk_low:false}});
  return route.fulfill({json:{ok:true}});
 });
 await page.goto('http://cloud.test/');await page.addScriptTag({path:fileURLToPath(new URL('../../infra/on_demand/cloud_toolbar.js',import.meta.url))});
 const rest=page.getByRole('button',{name:'備份並休息',exact:true}),busy=page.getByRole('button',{name:/^正在備份/}),bar=page.getByRole('complementary',{name:'雲端練習'});
 await expect(rest).toBeEnabled();return {cloud,rest,busy,bar};
}
test('OPS-BK3 while the backup before the rest is running it cannot be asked for again, and the page says how long it has been',async({page})=>{
 const {cloud,rest,busy,bar}=await restSetup(page);await rest.click();await expect.poll(()=>cloud.stops).toBe(1);
 await expect(busy).toBeDisabled();await expect(bar).toContainText('通常約 2 分鐘');
 // The state is asked for again, once a minute, and the machine still says it is running.
 for(const passed of ['1:05','2:10']){const asked=page.waitForResponse('http://cloud.test/cloud/status');await page.clock.runFor(65000);await asked;await page.waitForTimeout(100);
  await expect(busy).toBeDisabled();await expect(busy).toContainText(passed);await expect(bar).toContainText('通常約 2 分鐘');await expect(rest).toHaveCount(0);}
 expect(cloud.stops).toBe(1);await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 if(process.env.GUITARSCRIBE_SHOT)await bar.screenshot({path:process.env.GUITARSCRIBE_SHOT});
 // Done, but the state may lag a little: the button must not come back for that.
 cloud.answer!({status:202,json:{state:'stopping'}});await expect(bar).toContainText('正在休息關機');await page.clock.runFor(61000);await page.waitForTimeout(100);await expect(rest).toBeHidden();await expect(busy).toBeHidden();
 cloud.state='stopped';await page.clock.runFor(61000);await expect(bar).toContainText('雲端主機已休息');
 // Started again later, it can be put to rest again.
 cloud.state='running';await page.clock.runFor(61000);await expect(rest).toBeEnabled();
});
test('OPS-BK3 a backup that fails says so until the next look, and can be tried again',async({page})=>{
 const {cloud,rest,bar}=await restSetup(page);await rest.click();await expect.poll(()=>cloud.stops).toBe(1);
 cloud.answer!({status:503,json:{detail:'停機前備份尚未完成，主機保持開啟以保護您的練習稿。'}});
 await expect(bar).toContainText('停機前備份尚未完成');await expect(rest).toBeEnabled();await rest.click();await expect.poll(()=>cloud.stops).toBe(2);
});
