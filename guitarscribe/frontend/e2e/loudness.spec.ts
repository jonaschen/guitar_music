import {expect,test,type Page} from '@playwright/test';
import {chordSound,clipped,fromFirstSound,loudness,recordSound,takeOutOriginal,type GuitarEvent,type Heard,type Shown,type Stereo} from './listening';

// BUG-LOUD-01: everything the app plays at once has to fit into what the speakers can reproduce, at any volume setting.
const RATE=44100,SECONDS=48;
/** A loud, made-up recording: a changing bass and tune with drums on every beat, up to full scale. */
function song(){
  const x=new Float32Array(RATE*SECONDS);let seed=7,top=0;const noise=()=>(seed=seed*16807%2147483647)/1073741824-1;
  const bass=[82.4,110,98,73.4,123.5,87.3,92.5],tune=[330,392,440,494,349,587,311,415,523];
  for(let i=0;i<x.length;i++){const t=i/RATE,beat=t%.5,b=bass[Math.floor(t/.5)*3%7],m=tune[Math.floor(t/.25)*5%9];
    x[i]=.35*Math.sin(2*Math.PI*b*t)+.2*Math.sin(2*Math.PI*m*t)+.6*Math.exp(-beat*18)*Math.sin(2*Math.PI*62*beat)+.25*Math.exp(-beat*60)*noise();top=Math.max(top,Math.abs(x[i]));}
  return x.map(v=>v/top);
}
function wav(){
  const x=song(),b=Buffer.alloc(44+x.length*2);b.write('RIFF');b.writeUInt32LE(36+x.length*2,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);
  b.writeUInt32LE(RATE,24);b.writeUInt32LE(RATE*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(x.length*2,40);x.forEach((v,i)=>b.writeInt16LE(Math.round(v*32767),44+i*2));return b;
}
const names=['C','G','Am','F'],shapes=[[48,52,55,60,64,67],[43,47,50,55,59,67],[45,52,57,60,64,69],[41,48,53,57,60,65]];
const events:GuitarEvent[]=Array.from({length:SECONDS/2},(_,i)=>({id:'e'+i,track:'guitar',start:i*2,end:i*2+2,sustain_end:i*2+2,pitches:shapes[i%4],pitch_offsets:shapes[i%4].map((_,k)=>k*.012),pitch_velocities:shapes[i%4].map(()=>118),velocity:118,source_id:'c'+i,stroke:'D'} as unknown as GuitarEvent));
const key={key:'C',mode:'major'},score={
  schema_version:'1.0',song:{title:'Loud test',source_type:'local',duration_seconds:SECONDS},analysis:{...key,bpm:120,time_signature:'4/4',capo:0,confidence:1,warnings:[]},
  key_context:{source:key,target:key,shape:key,sounding:key,transpose_semitones:0,accidental_preference:'auto',audio_matches_notation:true},
  guitar:{tuning:[40,45,50,55,59,64],tuning_name:'EADGBE',capo:0,max_capo:8,max_fret:15,handedness:'right',difficulty:'beginner',tab_preference:'balanced'},
  beats:Array.from({length:SECONDS*2},(_,i)=>({time:i*.5,beat:i%4+1,measure:Math.floor(i/4)+1,confidence:1})),
  chords:events.map((e,i)=>({id:'c'+i,start:e.start,end:e.end,symbol:names[i%4],confidence:1,origin:'model',edited:false,voicing_id:null,available_voicings:[]})),
  melody:[],rhythm:{subdivision:8,pattern_id:'',display:['D',null,'D','U'],confidence:1,label:'test'},provenance:{beat_engine:'test',chord_engine:'test',melody_engine:'test',parameters:{}}};
async function open(page:Page){
  const ear=await recordSound(page);
  await page.route('**/api/v1/capabilities',r=>r.fulfill({json:{melody_available:false,youtube_enabled:true}}));
  await page.route('**/api/v1/jobs/loud-job',r=>r.fulfill({json:{id:'loud-job',status:'completed',progress:100,artifacts:['source'],score}}));
  await page.route('**/api/v1/jobs/loud-job/audio',r=>r.fulfill({body:wav(),contentType:'audio/wav'}));
  await page.route('**/revisions/*/history',r=>r.fulfill({json:[]}));await page.route('**/revisions',r=>r.fulfill({json:{revision_id:'auto-saved'}}));await page.route('**/rhythm-patterns?*',r=>r.fulfill({json:[]}));
  for(const path of ['**/scores/playback/manifest','**/scores/audition-playback?*'])await page.route(path,r=>r.fulfill({json:{revision:'loud',duration_seconds:SECONDS,bpm:120,time_signature:'4/4',events}}));
  await page.goto('/?job=loud-job');await expect(page.getByRole('button',{name:'播放',exact:true}).first()).toBeEnabled({timeout:20000});
  const volumes=async(value:string)=>{for(const name of ['原曲音量','和弦／根音音量'])await page.getByLabel(name,{exact:true}).fill(value);};
  /** A busy computer can make the recorder miss some; then it is done again. */
  const listen=async(seconds=4)=>{
    for(let turn=0;turn<5;turn++){let heard:Heard&{shown:Shown[]};await ear.start();await page.getByRole('button',{name:'播放',exact:true}).first().click();await expect(page.locator('.playback-status')).toContainText('播放中',{timeout:20000});
      await page.waitForTimeout(seconds*1000);heard=await ear.stop();await page.getByRole('button',{name:'暫停',exact:true}).click();await expect(page.locator('.playback-status')).toContainText('已暫停');
      if(heard.left.length>seconds*.7*heard.rate)return heard;}
    throw Error('the recorder kept missing sound');
  };
  return {ear,volumes,listen};
}
const loudest=(sound:Stereo)=>Math.max(...sound.map(ch=>ch.reduce((m,v)=>Math.max(m,Math.abs(v)),0)));

for(const speed of ['1','0.75'])test(`BUG-LOUD-01 recording and chords both at 100% never go past what the speakers can play (speed ${speed})`,async({page})=>{
  test.setTimeout(90000);const {volumes,listen}=await open(page);if(speed!=='1')await page.getByLabel('播放速度',{exact:true}).selectOption(speed);
  await volumes('1');const {sound}=fromFirstSound(await listen(),0);
  expect(clipped(sound),`loudest ${loudest(sound).toFixed(2)}`).toBe(0);
  // Turned all the way up it is still loud, not just turned down.
  expect(loudest(sound)).toBeGreaterThan(.65);
});
test('BUG-LOUD-01 at the usual volumes recording and chords sound as before, each on its own time',async({page})=>{
  test.setTimeout(90000);const {ear,listen}=await open(page),heard=await listen(),{sound}=fromFirstSound(heard),whole=await ear.original(0,SECONDS),{at}=takeOutOriginal(sound,whole,heard.rate);
  // What should be heard: the chords at 24%, at their written time in the recording, and the recording at 45%. Take away the first; the second must be all there is.
  const alone=sound.map(ch=>Float32Array.from(ch)) as Stereo;
  for(const event of events){const chord=chordSound(event,heard.rate,at,{from:0,to:SECONDS,speed:1});if(chord)for(const ch of alone)for(let i=Math.max(0,-chord.at);i<chord.sound.length&&chord.at+i<ch.length;i++)ch[chord.at+i]-=.24*chord.sound[i];}
  const original=takeOutOriginal(alone,whole,heard.rate);expect(original.gain).toBeCloseTo(.45,2);expect(Math.abs(original.at-at)).toBeLessThan(.0001);
  expect(loudness(original.rest[0])/loudness(sound[0])).toBeLessThan(.01);
});
test('BUG-LOUD-01 the shared output leaves usual sound untouched, holds back loud sound cleanly and delays everything alike',async({page})=>{
  await page.goto('/');
  const got=await page.evaluate(async()=>{
    const path='/src/speakers.ts',{openSpeakers,speakers}=await import(path),rate=44100,tones=[110,277];
    const play=async(level:number,through:boolean,lead=.06)=>{
      const context=new OfflineAudioContext(2,rate*3,rate);if(through)openSpeakers(context);
      for(const hz of tones){const osc=context.createOscillator(),gain=context.createGain();osc.frequency.value=hz;gain.gain.value=level/2;osc.connect(gain).connect(speakers(context));osc.start(lead);}
      return (await context.startRendering()).getChannelData(0);};
    const usual=await play(.6,false),same=await play(.6,true),loud=await play(1.8,true),top=(x:Float32Array)=>x.reduce((m,v)=>Math.max(m,Math.abs(v)),0);
    // The delay, and how far the usual sound is from what it was, from the very first moment.
    let delay=0,off=1e9;for(let d=0;d<600;d++){let worst=0;for(let i=0;i<rate*2;i+=5)worst=Math.max(worst,Math.abs(same[i+d]-usual[i]));if(worst<off){off=worst;delay=d;}}
    // Harshness: whatever is in the loud sound besides the two tones themselves.
    const harsh=(x:Float32Array)=>{const part=x.slice(rate,rate*2);let all=0,own=0;for(const v of part)all+=v*v;for(const hz of tones){let c=0,s=0;part.forEach((v,i)=>{c+=v*Math.cos(2*Math.PI*hz*i/rate);s+=v*Math.sin(2*Math.PI*hz*i/rate);});own+=(c*c+s*s)*2/part.length;}return Math.sqrt(Math.max(0,1-own/all));};
    const cut=(await play(1.8,false)).map(v=>Math.max(-1,Math.min(1,v)));
    return {delay:delay/rate*1000,off,loud:top(loud),harsh:harsh(loud),cut:harsh(cut)};
  });
  expect(got.off,JSON.stringify(got)).toBeLessThan(.003);expect(got.delay,JSON.stringify(got)).toBeLessThan(8);
  expect(got.loud,JSON.stringify(got)).toBeLessThan(1);expect(got.harsh,JSON.stringify(got)).toBeLessThan(got.cut/2);
});
test('BUG-LOUD-01 clicks and the written tune on top of a loud recording fit through the shared output too',async({page})=>{
  await page.goto('/');
  const [cut,held]=await page.evaluate(async samples=>{
    const at=['/src/speakers.ts','/src/metronomeVoice.ts','/src/connectedMelody.ts'],[{openSpeakers,speakers},{createMetronomeVoice},{playMelodyPhrase}]=await Promise.all(at.map(p=>import(p)));
    const play=async(through:boolean)=>{const context=new OfflineAudioContext(2,44100*4,44100);if(through)openSpeakers(context);
      const buffer=context.createBuffer(1,samples.length,44100),source=context.createBufferSource();buffer.copyToChannel(Float32Array.from(samples),0);source.buffer=buffer;source.connect(speakers(context));source.start(.06);
      for(let i=0;i<7;i++){createMetronomeVoice(context,.06+i*.5,i%4===0,1);playMelodyPhrase(context,[{start:i*.5,end:i*.5+.45,midi:60+i}],{scoreStart:0,scoreEnd:4,contextStart:.06,rate:1,peak:1});}
      return (await context.startRendering()).getChannelData(0).reduce((m,v)=>Math.max(m,Math.abs(v)),0);};
    return [await play(false),await play(true)];
  },Array.from(song().slice(0,RATE*4)));
  expect(cut).toBeGreaterThan(1.2);expect(held).toBeLessThan(1);
});
test('BUG-LOUD-01 the root practice player with everything at 100% and clicks on does not go past the limit',async({page})=>{
  test.setTimeout(60000);const ear=await recordSound(page);await page.route('**/loud.wav',r=>r.fulfill({body:wav(),contentType:'audio/wav'}));await page.goto('/');
  await page.evaluate(async()=>{const path='/src/rootPracticeAudio.ts',{RootPracticeAudio}=await import(path),player=(window as any).player=new RootPracticeAudio(()=>{});player.volume(1,1);
    player.metronome({bpm:120,beats:4,anchor:0});await player.play({url:'/loud.wav',start:0,end:40,loop:false,mode:'mix',notes:[{start:0,end:20,root:4},{start:20,end:40,root:9}]});});
  await ear.start();await page.waitForTimeout(4000);const {sound}=fromFirstSound(await ear.stop(),0);await page.evaluate(()=>(window as any).player.stop());
  expect(sound[0].length).toBeGreaterThan(RATE);expect(clipped(sound),`loudest ${loudest(sound).toFixed(2)}`).toBe(0);expect(loudest(sound)).toBeGreaterThan(.65);
});
