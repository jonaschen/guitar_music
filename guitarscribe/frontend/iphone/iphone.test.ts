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
/** What reached the page (the driver renames a button while it touches it, so tap() marks the button first): a slow simulator loses a touch or a key now and then. Lost ones are given again; one that arrived and did nothing is the app's fault. */
const listen=()=>run('window.__got=[];addEventListener("click",e=>{const b=e.target.closest("button,input");__got.push(b?b.dataset.wanted||b.textContent.trim():e.target.tagName);},true);addEventListener("keydown",e=>__got.push("key "+e.key),true);window.__keys=[];for(const t of ["keydown","keyup","compositionstart","compositionupdate","compositionend","beforeinput","input","change","blur"])addEventListener(t,e=>__keys.push([Math.round(performance.now()%1e5),t,e.key,e.keyCode,e.isComposing,e.inputType,e.data,e.target.value,(e.target.getAttribute?.("aria-label")||"").slice(0,6)].map(v=>v===undefined?"":String(v)).join("/")),true)');
const keys=()=>run<string[]>('return __keys.splice(0)');
async function arrives(what:string,give:()=>Promise<unknown>){
  for(let turn=1;;turn++){
    const before=await run<number>('return __got.length');await give();
    const got=await until(what,async()=>{const now=(await run<string[]>('return __got')).slice(before);return now.includes(what)&&now;},15000).catch(async()=>null);if(got)return;
    console.log(`the page did not get "${what}" (${turn}), but ${JSON.stringify((await run<string[]>('return __got')).slice(before))}`);if(turn===3)throw Error(`the page never got "${what}"`);
  }
}
/** A finger on the glass, at the place where the thing is drawn (nativeWebTap). */
const tap=(name:string)=>arrives(name,async()=>{
  const id=await until(name,()=>find(name));await run('arguments[0].scrollIntoView({block:"center"});arguments[0].dataset.wanted=arguments[1]',{[ELEMENT]:id},name);await new Promise(r=>setTimeout(r,400));await call('POST',`/element/${id}/click`,{});
});
const type=async(name:string,text:string)=>call('POST',`/element/${await find(name)}/value`,{text});
const status=()=>run<string>('return document.querySelector(".playback-status").textContent');
const seconds=async()=>Number(/([\d.]+) \/ /.exec(await status())?.[1]);
const shot=async(name:string)=>{writeFileSync(new URL(name+'.png',SHOTS),Buffer.from(await call('GET','/screenshot'),'base64'));};
/** Where the field with the cursor is, against what the keyboard leaves of the page. Both from the top of the page:
 *  with the keyboard open Safari measures a field from the top of what is seen, not from offsetTop, which made a field in full view look hidden. */
const field=()=>run<{name:string;top:number;bottom:number;seenTop:number;seenBottom:number}>(`const v=visualViewport,b=document.activeElement.getBoundingClientRect();
  return {name:document.activeElement.getAttribute('aria-label')||document.activeElement.tagName,top:b.top+scrollY,bottom:b.bottom+scrollY,seenTop:v.pageTop,seenBottom:v.pageTop+v.height}`);
type Field=Awaited<ReturnType<typeof field>>;
const inSight=(f:Field)=>f.top>=f.seenTop-1&&f.bottom<=f.seenBottom+1;
async function fieldInSight(name:string){
  const f=await until(`the cursor in ${name}, clear of the keyboard`,async()=>{const f=await field();return f.name===name&&inSight(f)&&f;}).catch(async e=>{throw Error(`${e.message}; now ${JSON.stringify(await field())}`);});
  assert.equal(await phone('isKeyboardShown'),true,'the keyboard is on the screen');console.log(`${name}: ${JSON.stringify(f)}`);
}
/** The next key itself, on the keyboard on the screen, as a finger would press it. */
async function press(which:RegExp){
  const web=await call('GET','/context');await call('POST','/context',{name:'NATIVE_APP'});
  try{
    const names:string[]=[];for(const kind of ['Button','Key'])for(const key of await call('POST','/elements',{using:'-ios class chain',value:`**/XCUIElementTypeKeyboard/**/XCUIElementType${kind}`})){const id=key[ELEMENT],name=String(await call('GET',`/element/${id}/attribute/name`));names.push(name);if(which.test(name)){await call('POST',`/element/${id}/click`,{});console.log(`pressed the key ${name}`);return;}}
    throw Error(`no such key among ${names.join(', ')}`);
  }finally{await call('POST','/context',{name:web});}
}
const next=()=>press(/^(next|return|go|done|下一|換行|前往|完成)/i);
/** Failed or not, a picture of every step is kept. */
const step=(name:string,file:string,body:()=>Promise<void>)=>test(name,{timeout:1200000},async()=>{
  await call('POST','/url',{url:`http://127.0.0.1:${PORT}/?job=loud-job`});await until('the song',()=>run('return !!document.querySelector(".playback-status")'),60000);await listen();
  try{await body();}finally{await shot(file).catch(()=>undefined);}
});

before(async()=>{
  mkdirSync(SHOTS,{recursive:true});site=await serve(PORT);
  const start=()=>call('POST','/session',{capabilities:{alwaysMatch:{platformName:'iOS',browserName:'Safari','appium:automationName':'XCUITest',...process.env.IPHONE_UDID?{'appium:udid':process.env.IPHONE_UDID}:{'appium:deviceName':'iPhone 17'},...process.env.WDA?{'appium:usePreinstalledWDA':true,'appium:prebuiltWDAPath':process.env.WDA}:{},
    'appium:nativeWebTap':true,'appium:webviewConnectTimeout':120000,'appium:connectHardwareKeyboard':false,'appium:forceSimulatorSoftwareKeyboardPresence':true,'appium:wdaLaunchTimeout':600000,'appium:simulatorStartupTimeout':300000,'appium:newCommandTimeout':300}}});
  // On a slow machine Safari may not open in time. Nothing of the app has run by then, so opening it again hides no fault of the app.
  for(let turn=1;!session;turn++)try{session=(await start()).sessionId;}catch(e){console.log(`Safari did not open (${turn}): ${String(e).slice(0,300)}`);if(turn===3)throw e;await new Promise(r=>setTimeout(r,10000));}
},{timeout:1500000});
after(async()=>{if(session)await call('DELETE','').catch(()=>undefined);site?.close();});

step('PBI-16d a touch starts the song and a touch pauses it','touch',async()=>{
  await tap('播放');await until('the song to move on',async()=>/播放中/.test(await status())&&await seconds()>1.5);
  await tap('暫停');await until('the pause',async()=>/已暫停/.test(await status()));
  const at=await seconds();await new Promise(r=>setTimeout(r,1500));assert.equal(await seconds(),at,'stays where it was paused');
});
step('PBI-16d the keyboard does not cover the lyric being written, nor the next one, and the words are kept','keyboard',async()=>{
  const before=site.saved.length;await tap('填寫 Bar 12 歌詞');await fieldInSight('Bar 12 歌詞');
  await type('Bar 12 歌詞','la la');await fieldInSight('Bar 12 歌詞');await shot('keyboard-bar-12');
  await keys();await arrives('key Enter',next);await fieldInSight('Bar 13 歌詞').catch(async e=>{throw Error(`${e.message}; the page got ${(await keys()).join(' ')}`);});
  await until('the words to be saved',async()=>site.saved.slice(before).some(s=>JSON.stringify(s).includes('la la')));
  // The check itself: a field moved behind the keyboard, or above the page, must be noticed.
  for(const way of [-450,1100]){await run('scrollBy({top:arguments[0],behavior:"instant"})',way);await until(`the field to be out of sight (${way})`,async()=>!inSight(await field()),15000);console.log(`moved ${way}: ${JSON.stringify(await field())}`);}
});
step('PBI-16d after the lock screen the song goes on from the right place, or says it is paused','lock',async()=>{
  await tap('播放');await until('the song to move on',async()=>await seconds()>1.5);
  // A slow machine can be late to notice that the screen went dark; what counts is that it did.
  for(let turn=1;;turn++)try{await phone('lock').catch(e=>console.log(`lock: ${e.message}`));await until('the lock screen',()=>phone('isLocked'),30000);break;}catch(e){if(turn===4)throw e;}assert.equal(await phone('isLocked'),true,'the phone is locked');await new Promise(r=>setTimeout(r,5000));await shot('locked');await phone('unlock');
  const back=await until('the page',async()=>await status()),at=await seconds();await new Promise(r=>setTimeout(r,2000));const now=await status(),later=await seconds();
  console.log(`after the lock screen: ${back} -> ${now}`);
  // What the screen says must be true: "playing" moves on, "paused" stays.
  if(/播放中/.test(now))assert.ok(later-at>1,`says it plays but went from ${at} to ${later} s`);else{assert.match(now,/已暫停/);assert.equal(later,at);await tap('播放');}
  const from=await seconds();await until('the song to play on',async()=>/播放中/.test(await status())&&await seconds()>from+1);
  await tap('暫停');await until('the pause',async()=>/已暫停/.test(await status()));
});
// To find out: twice in four the first next key on a fresh page reached the page but did not go on to the next bar.
const open=async()=>{await call('POST','/url',{url:`http://127.0.0.1:${PORT}/?job=loud-job`});await until('the song',()=>run('return !!document.querySelector(".playback-status")'),60000);await listen();};
step('probe: the first next key on a fresh page','probe',async()=>{
  const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));let stuck=0;
  for(let round=1;round<=10;round++){
    if(round>1)await open();
    await tap('填寫 Bar 12 歌詞');await fieldInSight('Bar 12 歌詞');await type('Bar 12 歌詞','la la');await fieldInSight('Bar 12 歌詞');if(round%2)await shot('unused');
    const typed=await keys();await next();await sleep(4000);const now=(await field()).name;if(now!=='Bar 13 歌詞')stuck++;
    console.log(`probe ${round}: first next -> ${now}\n   typed ${typed.slice(-6).join(' ')}\n   then ${(await keys()).join(' ')}`);
    if(now==='Bar 12 歌詞'){await next();await sleep(4000);console.log(`probe ${round}: second next -> ${(await field()).name}\n   then ${(await keys()).join(' ')}`);}
  }
  console.log(`probe: stuck ${stuck} of 10`);
});
