import {expect,test,type Page} from '@playwright/test';
import {clicksIn,clipped,differences,fromFirstSound,loudness,pitchIn,recordSound,takeOutOriginal,type Heard,type Shown,type Stereo} from './listening';
import {SECONDS,serveSong,wav} from './madeUpSong';

// PBI-16f: what is really heard on the root page and on the page for the chords of one section. "Original only" must be the
// recording and nothing else; accepted roots and clicks must come on time; a loop must come back to the same place.
const A=4,B=10,bpm=120,source={job_id:'loud-job',fingerprint:'a'.repeat(64),duration:SECONDS,source_start:0},sha='b'.repeat(64);
// Ab, then D, then a part still to be decided, where only the original may be heard.
const roots=[{start:0,end:4,root:null},{start:4,end:6,root:8},{start:6,end:8.5,root:2},{start:8.5,end:SECONDS,root:null}].map((s,i)=>({id:'r'+i,original_root:null,status:s.root===null?'pending':'confirmed',...s}));
const tones=[{start:4,end:6,midi:44},{start:6,end:8.5,midi:50}];
const ms=(v:number)=>`${v.toFixed(1)} ms`,middle=(v:number[])=>[...v].sort((a,b)=>a-b)[Math.floor(v.length/2)]??NaN;

async function serve(page:Page){
  await serveSong(page);const whole=wav(),section={id:'verse',start:A,end:B,label:'verse',display_label:'主歌'};
  const sections=[{id:'intro',start:0,end:A,label:'intro',display_label:'前奏'},section,{id:'outro',start:B,end:SECONDS,label:'outro',display_label:'尾奏'}].map(s=>({...s,name_review_status:'user_confirmed',boundary_review_status:'user_confirmed',note:'',model_sections:[]}));
  const bound={...source,audio_sha256:sha},same={job_id:source.job_id,version:1,current_source:bound,source_matches:true,updated_at:null};
  await page.route('**/api/v1/jobs/loud-job/**',r=>{const path=new URL(r.request().url()).pathname;
    if(path.endsWith('/audio')){const m=/bytes=(\d+)-(\d*)/.exec(r.request().headers().range??'');if(!m)return r.fulfill({body:whole,contentType:'audio/wav',headers:{'accept-ranges':'bytes'}});
      const from=Number(m[1]),to=m[2]?Math.min(Number(m[2]),whole.length-1):whole.length-1;return r.fulfill({status:206,body:whole.subarray(from,to+1),contentType:'audio/wav',headers:{'accept-ranges':'bytes','content-range':`bytes ${from}-${to}/${whole.length}`}});}
    if(path.endsWith('/root-practice'))return r.fulfill({json:{job_id:source.job_id,version:1,updated_at:null,document:{schema_version:1,source,segments:roots}}});
    if(path.endsWith('/root-candidates'))return r.fulfill({json:{state:'unavailable',message:'未準備'}});
    if(path.endsWith('/song-structure'))return r.fulfill({json:{...same,document:{schema_version:1,candidate_sha256:null,source:bound,sections}}});
    if(path.endsWith('/chord-practice'))return r.fulfill({json:{...same,document:{schema_version:1,source:bound,segments:[{id:'c0',start:0,end:SECONDS,original_symbol:'C',symbol:'C',status:'confirmed'}]}}});
    return r.fallback();});
}
type Ear=Awaited<ReturnType<typeof recordSound>>;
/** A busy computer can make the recorder miss some; then it is done again, and it is never counted against the app. */
async function record(page:Page,ear:Ear,begin:()=>Promise<void>,end:()=>Promise<void>,seconds=8.5){
  for(let turn=0;turn<6;turn++){let heard:Heard&{shown:Shown[]};await ear.start();await begin();await page.waitForTimeout(seconds*1000);heard=await ear.stop();await end();if(heard.left.length>(seconds-.7)*heard.rate)return heard;}
  throw Error('the recorder kept missing sound; no judgement about the app');
}
/** One round of the loop and the start of the next, each found in the song by itself, with the original taken out. */
async function rounds(ear:Ear,heard:Heard,problems:string[],volume=.75){
  const {sound,frame}=fromFirstSound(heard),rate=heard.rate,whole=await ear.original(0,20),cut=(a:number,b:number)=>sound.map(ch=>ch.slice(Math.round(a*rate),Math.round(b*rate))) as Stereo;
  const first=takeOutOriginal(cut(0,3),whole,rate),turn=B-first.at,early=cut(0,turn-.02),late=cut(turn+.02,Math.min(turn+1.9,sound[0].length/rate));
  if(Math.abs(first.at-A-.05)>.02)problems.push(`starts at ${first.at.toFixed(3)} s`);
  const parts=[early,late].map(heard=>({heard,...takeOutOriginal(heard,whole,rate)}));
  if(Math.abs(parts[1].at-A-.02)>.002)problems.push(`the second round starts ${ms((parts[1].at-A-.02)*1000)} from the first`);
  for(const p of parts)if(Math.abs(p.gain-volume)>.02)problems.push(`the original is heard at ${p.gain.toFixed(2)}`);
  return {parts,rate,sound,frame,first:first.at};
}
/** Whatever is heard besides the original, which is meant to be all there is. The shared output takes about 3% off the loudest drum. */
function onlyOriginal(part:{rest:Stereo;heard:Stereo;at:number},rate:number,problems:string[]){
  for(const d of differences(part.rest,part.heard,rate,.06,.001))problems.push(`something besides the original at ${(part.at+d.from).toFixed(2)}–${(part.at+d.to).toFixed(2)} s (${Math.round(d.share*100)}%)`);
}
/** One accepted root as it is meant to sound, made here from its description: six harmonics, 15 ms to come and go. Phase is free: a browser may start a tone anywhere in its wave. */
const wave=(p:number)=>{let v=0;for(let h=1;h<=6;h++)v+=Math.sin(2*Math.PI*h*p)/h**1.5;return v;},peak=Math.max(...Array.from({length:4096},(_,i)=>wave(i/4096)));
type Tone={start:number;end:number;midi:number};
const toneAt=(t:Tone,time:number,phase:number,shift=0)=>{const age=time-t.start-shift,left=t.end+shift-time;return age<=0||left<=0?0:.3*.5*Math.min(1,age/.015,left/.015)*wave(440*2**((t.midi-69)/12)*(time-t.start)+phase)/peak;};
/** How far each root comes and goes from its time, from the best fit within 80 ms. */
function judgeRoots(part:{rest:Stereo;heard:Stereo;at:number},rate:number,problems:string[]){
  const x=Float32Array.from(part.rest[0],(v,i)=>(v+part.rest[1][i])/2),until=part.at+x.length/rate,off:number[]=[],left=Float32Array.from(x);
  const heard=tones.filter(t=>Math.min(t.end,until)-Math.max(t.start,part.at)>.5).map(t=>{
    const from=Math.max(0,t.start-part.at+.1),to=Math.min(x.length/rate,t.end-part.at-.1),pitch=pitchIn(part.rest,rate,from,to);if(pitch!==t.midi)problems.push(`at ${t.start} s the root is ${pitch} instead of ${t.midi}`);
    let phase=0,least=Infinity;const miss=(p:number)=>{let sum=0;for(let i=Math.round(from*rate);i<Math.min(to,from+.4)*rate;i+=16)sum+=(x[i]-toneAt(t,part.at+i/rate,p))**2;return sum;};
    for(let p=0;p<1;p+=.01){const m=miss(p);if(m<least){least=m;phase=p;}}for(let p=phase-.01,near=phase;p<=near+.01;p+=.0005){const m=miss(p);if(m<least){least=m;phase=p;}}
    x.forEach((_,i)=>{left[i]-=toneAt(t,part.at+i/rate,phase);});return {t,phase};});
  for(const at of [4,6,8.5]){const begin=Math.round((at-part.at-.12)*rate),end=begin+Math.round(.24*rate);if(begin<0||end>x.length)continue;
    let best=0,least=Infinity;for(let shift=-.08;shift<=.0801;shift+=.001){let sum=0;for(let i=begin;i<end;i+=4){const time=part.at+i/rate;let v=x[i];for(const h of heard)if(h.t.start===at||h.t.end===at)v-=toneAt(h.t,time,h.phase,shift);sum+=v*v;}if(sum<least){least=sum;best=shift;}}
    off.push(best*1000);if(Math.abs(best)>.015)problems.push(`the root at ${at} s changes ${ms(best*1000)} off`);}
  for(const d of differences([left,left],part.heard,rate,.08,.002))problems.push(`something else is heard, or missing, at ${(part.at+d.from).toFixed(2)}–${(part.at+d.to).toFixed(2)} s (${Math.round(d.share*100)}%)`);
  return off;
}
async function openRoots(page:Page){
  const ear=await recordSound(page);await serve(page);await page.goto('/?job=loud-job&practice=roots');await expect(page.getByRole('main',{name:'根音抓歌練習'})).toBeVisible({timeout:20000});
  const tools=page.locator('details.root-advanced');if(!await tools.evaluate(el=>(el as HTMLDetailsElement).open))await page.getByText('練習設定與進階工具',{exact:true}).click();
  await page.getByLabel('連聽起點秒數',{exact:true}).fill(String(A));await page.getByLabel('連聽終點秒數',{exact:true}).fill(String(B));
  const button=(name:string)=>page.getByRole('button',{name,exact:true}),playing=page.getByLabel('正在播放範圍',{exact:true});
  const listen=(start:string,seconds?:number)=>record(page,ear,async()=>{await button(start).click();await expect(playing).toContainText('正在播放',{timeout:20000});},async()=>{await button('暫停播放').click();await expect(playing).toHaveCount(0);},seconds);
  /** With the accepted roots: the page adds them once they have been looked back on, not when only the original was asked for. */
  const withRoots=async()=>{/* Low enough for the shared output to leave everything as it is. */await page.getByLabel('練習原曲音量',{exact:true}).fill('0.4');await button('回顧我的行進（含已採用根音）').click();await expect(playing).toContainText('正在播放',{timeout:20000});await button('暫停播放').click();await expect(playing).toHaveCount(0);return listen('播放選取範圍');};
  return {ear,listen,withRoots,button};
}
test('PBI-16f the root page plays the original alone, comes back to the same place, and its cursor keeps up',async({page})=>{
  test.setTimeout(120000);const {ear,listen,button}=await openRoots(page),problems:string[]=[];await button('開啟視覺化').click();await expect(page.getByLabel('頻譜定位時間',{exact:true})).toBeVisible();
  const heard=await listen('播放原曲範圍'),{parts,rate,sound,frame,first}=await rounds(ear,heard,problems);for(const p of parts)onlyOriginal(p,rate,problems);
  const behind=heard.shown.flatMap(s=>{const t=first+(s.clock*rate-frame)/rate;return t>A+.3&&t<B-.1?[(t-s.position)*1000]:[];});console.log(`cursor ${ms(middle(behind))} behind the sound, ${behind.length} looks`);
  if(!(behind.length>20)||Math.abs(middle(behind))>120)problems.push(`the cursor is ${ms(middle(behind))} behind the sound`);
  expect(clipped(sound)).toBe(0);expect(problems,problems.join('\n')).toEqual([]);
});
test('PBI-16f accepted roots sound at their own time and pitch, and undecided parts are the original alone',async({page})=>{
  test.setTimeout(120000);const {ear,withRoots}=await openRoots(page),problems:string[]=[],{parts,rate,sound}=await rounds(ear,await withRoots(),problems,.4);
  const off=parts.flatMap(p=>judgeRoots(p,rate,problems));console.log('roots off by',off.map(ms).join(', '));
  expect(off.length).toBeGreaterThan(1);expect(clipped(sound)).toBe(0);expect(problems,problems.join('\n')).toEqual([]);
});
test('BUG-SLOWSTART-02 a busy page still starts the original in time with the accepted roots',async({page})=>{
  // After each click the page is held up once, while the recording is made ready to play.
  test.setTimeout(120000);const {ear,withRoots}=await openRoots(page),problems:string[]=[];
  await page.evaluate(()=>{let busy=false;addEventListener('click',()=>{busy=true;},true);const make=BaseAudioContext.prototype.createBufferSource;
    BaseAudioContext.prototype.createBufferSource=function(){if(busy){busy=false;for(const until=performance.now()+130;performance.now()<until;);}return make.call(this);};});
  const {parts,rate}=await rounds(ear,await withRoots(),[],.4),off=judgeRoots(parts[0],rate,problems);console.log('roots off by',off.map(ms).join(', '));
  expect(off.length).toBeGreaterThan(0);expect(problems,problems.join('\n')).toEqual([]);
});
test('PBI-16f clicks on the root page fall on the beats, with the first beat of the bar stressed',async({page})=>{
  test.setTimeout(120000);const {ear,listen}=await openRoots(page),problems:string[]=[];
  await page.getByLabel('節拍器 BPM',{exact:true}).fill(String(bpm));await page.getByLabel('小節對齊點秒數',{exact:true}).fill('0.25');await page.getByText('播放時加入節拍聲',{exact:true}).click();
  const {parts,rate}=await rounds(ear,await listen('播放原曲範圍'),problems);let count=0;
  for(const p of parts)for(const c of clicksIn(p.rest,rate)){const beat=(p.at+c.at-.25)/.5,n=Math.round(beat),late=(beat-n)*500;count++;if(Math.abs(late)>15)problems.push(`a click at ${(p.at+c.at).toFixed(2)} s is ${ms(late)} from the beat`);else if((n%4===0)!==c.strong)problems.push(`the click at ${(p.at+c.at).toFixed(2)} s has the wrong stress`);}
  const due=parts.reduce((n,p)=>n+p.rest[0].length/rate*2,0);console.log(`${count} clicks, about ${due.toFixed(1)} due`);
  expect(Math.abs(count-due)).toBeLessThan(2.5);expect(problems,problems.join('\n')).toEqual([]);
});
test('PBI-16f the listening tells when the original comes 60 ms late or something is mixed into it',async({page})=>{
  // The recording starts late while the roots keep their time, so against the recording the roots come early.
  test.setTimeout(120000);const {ear,withRoots}=await openRoots(page);
  await page.evaluate(()=>{const start=AudioBufferSourceNode.prototype.start;AudioBufferSourceNode.prototype.start=function(when=0,...rest:any[]){return (start as any).call(this,(this.buffer?.duration??0)>5?when+.06:when,...rest);};});
  const {parts,rate}=await rounds(ear,await withRoots(),[]),late:string[]=[],mixed:string[]=[];
  judgeRoots(parts[0],rate,late);onlyOriginal(parts[0],rate,mixed);
  expect(late.filter(p=>/changes -(5[5-9]|6[0-5])\.\d ms off/.test(p)).length,late.join('\n')).toBeGreaterThan(0);expect(mixed.length).toBeGreaterThan(0);
});
test('PBI-16f the section page plays the original alone, stays inside A–B, and falls silent when paused',async({page})=>{
  test.setTimeout(120000);const ear=await recordSound(page),problems:string[]=[];await serve(page);
  // This page uses the browser's own player; lead it past the recorder.
  await page.addInitScript(()=>{const play=HTMLMediaElement.prototype.play,led=new WeakSet<HTMLMediaElement>();HTMLMediaElement.prototype.play=function(){if(!led.has(this)){led.add(this);const context=new AudioContext();context.createMediaElementSource(this).connect(context.destination);/* Until the recorder runs, the player's first sound would be lost to it. */return context.resume().then(()=>play.call(this));}return play.call(this);};});
  await page.goto(`/?practice=chords&job=loud-job&structure=verse&structure_source=${source.fingerprint}&section_start=${A}&section_end=${B}`);
  await expect(page.getByRole('heading',{name:'已鎖定：主歌',exact:true})).toBeVisible({timeout:20000});
  const start=page.getByRole('button',{name:'播放原曲範圍',exact:true}),pause=page.getByRole('button',{name:'暫停原曲',exact:true});
  const heard=await record(page,ear,async()=>{await start.click();await expect(pause).toBeVisible({timeout:20000});await page.waitForTimeout(8500);await pause.click();},async()=>{},1.2);
  await page.evaluate(async url=>{const s=(window as any).__sound;await s.context.decodeAudioData(await (await fetch(url)).arrayBuffer());},await page.locator('audio').evaluate(el=>(el as HTMLAudioElement).src));
  const {sound}=fromFirstSound(heard,0),rate=heard.rate,whole=await ear.original(0,20),size=Math.round(rate*.01),quiet=(i:number)=>loudness(sound[0],i,i+size)<1e-4;
  let end=sound[0].length-size;while(end>0&&quiet(end))end-=size;const silent=sound[0].length/rate-end/rate;if(silent<.8)problems.push(`${silent.toFixed(2)} s of silence after the pause`);
  // Every quarter of a second is found in the song by itself. Only the one with the turn may hold two places at once.
  const places:number[]=[];let odd=0;for(let t=0;t<end/rate-.3;t+=.25){const o=takeOutOriginal(sound.map(ch=>ch.slice(Math.round(t*rate),Math.round((t+.25)*rate))) as Stereo,whole,rate);
    if(o.likeness>.995&&Math.abs(o.gain-1)<.02&&loudness(o.rest[0])<.01)places.push(o.at);else odd++;}
  const turns=places.flatMap((p,i)=>i&&p<places[i-1]?[i]:[]);console.log(`${places.length} places from ${Math.min(...places).toFixed(3)} to ${(Math.max(...places)+.25).toFixed(3)} s, ${odd} mixed, ${turns.length} turn, ${silent.toFixed(2)} s silent`);
  if(odd>2)problems.push(`${odd} moments are not the original alone`);if(turns.length!==1)problems.push(`${turns.length} turns instead of one`);
  if(Math.abs(places[0]-A)>.05)problems.push(`starts at ${places[0].toFixed(3)} s`);if(Math.min(...places)<A-.05||Math.max(...places)+.25>B+.15)problems.push('sound from outside A–B');
  // Within a round nothing is left out or said twice.
  for(let i=1;i<places.length;i++)if(!turns.includes(i)){const step=(places[i]-places[i-1])/.25;if(Math.abs(step-Math.round(step))>.01||step>3)problems.push(`a jump at ${places[i].toFixed(2)} s`);}
  expect(problems,problems.join('\n')).toEqual([]);
});
