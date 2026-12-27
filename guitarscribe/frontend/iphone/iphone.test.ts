import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {mkdirSync,writeFileSync} from 'node:fs';
import {serve} from './serve.ts';

// PBI-16d: the app in Safari on Apple's iPhone simulator: real touches, the keyboard on the screen, and the lock screen.
// A simulator is not a phone: speed, speakers, headphones and calls are not covered. Only a made-up song is used.
const APPIUM='http://127.0.0.1:4723',PORT=5290,SHOTS=new URL('../../output/iphone/',import.meta.url),ELEMENT='element-6066-11e4-a52e-4f735466cecf';
let session='',site:Awaited<ReturnType<typeof serve>>;
async function call(method:string,path:string,body?:unknown){
  // Not fetch: that gives up after five minutes, and the first start of a phone can take longer.
  const [status,text]=await new Promise<[number,string]>((done,fail)=>{const q=request(APPIUM+(session?`/session/${session}`:'')+path,{method,headers:{'content-type':'application/json'}},r=>{let t='';r.setEncoding('utf8');r.on('data',c=>t+=c);r.on('end',()=>done([r.statusCode!,t]));});q.on('error',fail);q.end(body===undefined?undefined:JSON.stringify(body));});
  const got=JSON.parse(text);if(status>=400)throw Error(`${method} ${path}: ${got.value?.message??status}`);return got.value;
}
const run=<T>(script:string,...args:unknown[]):Promise<T>=>call('POST','/execute/sync',{script,args});
const phone=(command:string,args:object={})=>call('POST','/execute/sync',{script:`mobile: ${command}`,args:[args]});
async function until<T>(what:string,look:()=>Promise<T|false|null|undefined>,ms=60000):Promise<T>{
  const end=Date.now()+ms;let last:unknown;for(;;){try{const got=await look();if(got)return got;}catch(e){last=e;}if(Date.now()>end)throw Error(`waited ${ms/1000} s for ${what}${last?`; ${last}`:''}`);await new Promise(r=>setTimeout(r,250));}
}
/** A button or field by the name it is known by: its label, or else the words on it. */
const find=async(name:string)=>(await call('POST','/element',{using:'xpath',value:`(//button|//input)[@aria-label="${name}" or (not(@aria-label) and normalize-space()="${name}")][not(@disabled)]`}))[ELEMENT] as string;
/** A finger on the glass, at the place where the thing is drawn (nativeWebTap). */
async function tap(name:string){
  const id=await until(name,()=>find(name));await run('arguments[0].scrollIntoView({block:"center"})',{[ELEMENT]:id});await new Promise(r=>setTimeout(r,400));await call('POST',`/element/${id}/click`,{});
}
const type=async(name:string,text:string)=>call('POST',`/element/${await find(name)}/value`,{text});
const status=()=>run<string>('return document.querySelector(".playback-status").textContent');
const seconds=async()=>Number(/([\d.]+) \/ /.exec(await status())?.[1]);
const shot=async(name:string)=>{writeFileSync(new URL(name+'.png',SHOTS),Buffer.from(await call('GET','/screenshot'),'base64'));};
/** Where the field with the cursor is, against what the keyboard leaves of the page. */
const field=()=>run<{name:string;top:number;bottom:number;seenTop:number;seenBottom:number;page:number}>(`const v=visualViewport,b=document.activeElement.getBoundingClientRect();
  return {name:document.activeElement.getAttribute('aria-label')||document.activeElement.tagName,top:b.top,bottom:b.bottom,seenTop:v.offsetTop,seenBottom:v.offsetTop+v.height,page:innerHeight}`);
async function fieldInSight(name:string){
  const f=await until(`the cursor in ${name}, clear of the keyboard`,async()=>{const f=await field();return f.name===name&&f.top>=f.seenTop&&f.bottom<=f.seenBottom&&f;}).catch(async e=>{throw Error(`${e.message}; now ${JSON.stringify(await field())}`);});
  assert.equal(await phone('isKeyboardShown'),true,'the keyboard is on the screen');console.log(`${name}: ${JSON.stringify(f)}`);
}
const look=()=>run<string>(`const v=visualViewport,b=document.activeElement.getBoundingClientRect();return JSON.stringify({name:document.activeElement.getAttribute('aria-label')||document.activeElement.tagName,top:b.top,bottom:b.bottom,offsetTop:v.offsetTop,height:v.height,pageTop:v.pageTop,scrollY,inner:innerHeight,client:document.documentElement.clientHeight,doc:document.documentElement.scrollHeight})`);
const PROBES=[['nothing','return 1'],['scrollIntoView center','document.activeElement.scrollIntoView({block:"center"})'],['scrollIntoView nearest','document.activeElement.scrollIntoView({block:"nearest"})'],
  ['scrollBy','const v=visualViewport,b=document.activeElement.getBoundingClientRect();scrollBy({top:b.top-v.offsetTop-v.height/3,behavior:"instant"})'],['focus again','const e=document.activeElement;e.blur();e.focus()']];
async function next(){
  const web=await call('GET','/context');await call('POST','/context',{name:'NATIVE_APP'});
  try{
    const keys=await call('POST','/elements',{using:'-ios class chain',value:'**/XCUIElementTypeKeyboard/**/XCUIElementTypeButton'}),names:string[]=[];
    for(const key of keys){const id=key[ELEMENT],name=String(await call('GET',`/element/${id}/attribute/name`));names.push(name);if(/^(next|return|go|done|下一|換行|前往|完成)/i.test(name)){await call('POST',`/element/${id}/click`,{});console.log(`pressed the key ${name}`);return;}}
    throw Error(`no next key among ${names.join(', ')}`);
  }finally{await call('POST','/context',{name:web});}
}
/** Failed or not, a picture of every step is kept. */
const step=(name:string,file:string,body:()=>Promise<void>)=>test(name,{timeout:420000},async()=>{
  await call('POST','/url',{url:`http://127.0.0.1:${PORT}/?job=loud-job`});await until('the song',()=>run('return !!document.querySelector(".playback-status")'),60000);
  try{await body();}finally{await shot(file).catch(()=>undefined);}
});

before(async()=>{
  mkdirSync(SHOTS,{recursive:true});site=await serve(PORT);
  const got=await call('POST','/session',{capabilities:{alwaysMatch:{platformName:'iOS',browserName:'Safari','appium:automationName':'XCUITest',...process.env.IPHONE_UDID?{'appium:udid':process.env.IPHONE_UDID}:{'appium:deviceName':'iPhone 17'},...process.env.WDA?{'appium:usePreinstalledWDA':true,'appium:prebuiltWDAPath':process.env.WDA}:{},
    'appium:nativeWebTap':true,'appium:webviewConnectTimeout':120000,'appium:connectHardwareKeyboard':false,'appium:forceSimulatorSoftwareKeyboardPresence':true,'appium:wdaLaunchTimeout':600000,'appium:simulatorStartupTimeout':300000,'appium:newCommandTimeout':300}}});
  session=got.sessionId;
},{timeout:1200000});
after(async()=>{if(session)await call('DELETE','').catch(()=>undefined);site?.close();});

step('PBI-16d a touch starts the song and a touch pauses it','touch',async()=>{
  await tap('播放');await until('the song to move on',async()=>/播放中/.test(await status())&&await seconds()>1.5);
  await tap('暫停');await until('the pause',async()=>/已暫停/.test(await status()));
  const at=await seconds();await new Promise(r=>setTimeout(r,1500));assert.equal(await seconds(),at,'stays where it was paused');
});
step('PBI-16d the keyboard does not cover the lyric being written, nor the next one, and the words are kept','keyboard',async()=>{
  const before=site.saved.length;await tap('填寫 Bar 12 歌詞');await fieldInSight('Bar 12 歌詞');
  await type('Bar 12 歌詞','la la');await fieldInSight('Bar 12 歌詞');await shot('keyboard-bar-12');
  // The key itself, on the keyboard on the screen, as a finger would press it.
  await next();
  for(let bar=13;bar<18;bar++){
    await new Promise(r=>setTimeout(r,2000));const seen=await look();console.log(`probe Bar ${bar} after next: ${seen}`);
    if(bar===13)await shot('keyboard-bar-13');
    const [name,script]=PROBES[bar-13];await run(script);await new Promise(r=>setTimeout(r,1500));console.log(`probe Bar ${bar} after ${name}: ${await look()}`);if(bar<17)await next();
  }
  await tap('填寫 Bar 12 歌詞').catch(()=>undefined);
  await fieldInSight('Bar 13 歌詞');
  await until('the words to be saved',async()=>site.saved.slice(before).some(s=>JSON.stringify(s).includes('la la')));
});
step('PBI-16d after the lock screen the song goes on from the right place, or says it is paused','lock',async()=>{
  await tap('播放');await until('the song to move on',async()=>await seconds()>1.5);
  // A slow machine can be late to notice that the screen went dark; what counts is that it did.
  await phone('lock').catch(e=>console.log(`lock: ${e.message}`));await until('the lock screen',()=>phone('isLocked'),120000);assert.equal(await phone('isLocked'),true,'the phone is locked');await new Promise(r=>setTimeout(r,5000));await shot('locked');await phone('unlock');
  const back=await until('the page',async()=>await status()),at=await seconds();await new Promise(r=>setTimeout(r,2000));const now=await status(),later=await seconds();
  console.log(`after the lock screen: ${back} -> ${now}`);
  // What the screen says must be true: "playing" moves on, "paused" stays.
  if(/播放中/.test(now))assert.ok(later-at>1,`says it plays but went from ${at} to ${later} s`);else{assert.match(now,/已暫停/);assert.equal(later,at);await tap('播放');}
  const from=await seconds();await until('the song to play on',async()=>/播放中/.test(await status())&&await seconds()>from+1);
  await tap('暫停');await until('the pause',async()=>/已暫停/.test(await status()));
});
