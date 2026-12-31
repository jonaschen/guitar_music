import {expect,type Page} from '@playwright/test';
import {parseJianpuBar} from '../src/jianpu';
import {buildGridBeats} from '../src/constantBeatGrid';
import {createStretcher} from '../src/timeStretch';
import type {SongScore} from '../src/types';
import {beatsOf,tuneFor} from './walkSteps';
import {clicksIn,clipped,differences,fromFirstSound,loudest,loudness,pitchIn,placesInSong,recordSound,takeOutChords,takeOutOriginal,tonesIn,type Heard,type Shown,type Stereo} from './listening';

// PBI-16c/16e: what a song really sounds like in the app: is the recording whole, does every chord sound on time, do the
// clicks fall on the beats. The same steps and limits judge copies of real songs (real-walk) and the made-up song in CI.
const SECONDS=9,ms=(v:number)=>`${v.toFixed(1)} ms`,middle=(v:number[])=>[...v].sort((a,b)=>a-b)[Math.floor(v.length/2)]??NaN;
/** Plays a song in each way and tells what was heard and what is wrong with it. Nothing is saved. `only` picks steps by name. */
export async function walkSound(page:Page,song:{url:string;duration:number},only?:RegExp):Promise<{notes:string[];problems:string[]}>{
  const problems:string[]=[],notes:string[]=[],ear=await recordSound(page);let written:any=null;const played:{score:SongScore|null}={score:null};
  page.on('dialog',d=>void d.accept());
  // The score exactly as the app sends it off to be played: the judge of what should be heard.
  page.on('request',q=>{if(/\/scores\/(playback\/manifest|chord-entry-performance|audition-playback)/.test(q.url())){const body=q.postDataJSON();played.score=body?.score??body;}});
  page.on('response',async r=>{if(/\/scores\/(playback\/manifest|chord-entry-performance|audition-playback)/.test(r.url())&&r.ok()){const body=await r.json().catch(()=>null);written=body?.candidate??body;}});
  const step=async(name:string,action:(say:(text:string)=>void,wrong:(text:string)=>void)=>Promise<void>)=>{
    if(only&&!only.test(name))return;
    try{await action(t=>notes.push(`${name}: ${t}`),t=>problems.push(`${name}: ${t}`));}catch(e){problems.push(`${name}: ${String((e as Error).message).replace(/\u001b\[\d+m/g,'').split('\n').filter(l=>l.trim()).slice(0,4).join(' | ').slice(0,420)}`);}
  };
  const playing=page.locator('.playback-status'),pause=async()=>{await page.getByRole('button',{name:'暫停',exact:true}).click();await expect(playing).toContainText('已暫停');};
  /** A busy computer can make the recorder miss some; then it is done again, and it is never counted against the app. */
  const record=async(begin:()=>Promise<void>,end:()=>Promise<void>,seconds=SECONDS)=>{
    let heard:Heard&{shown:Shown[]}|null=null;
    for(let turn=0;turn<6;turn++){await ear.start();await begin();await page.waitForTimeout(seconds*1000);heard=await ear.stop();await end();if(heard.left.length>seconds*.8*heard.rate)return heard;notes.push(`recorded again: ${heard.lost} samples missed`);}
    throw Error('the recorder kept missing sound; no judgement about the app');
  };
  await page.goto(song.url);
  const chords=page.locator('.song-sheet button[data-chord-id]');await expect(chords.first()).toBeVisible({timeout:60000});await expect(page.getByRole('button',{name:'播放',exact:true}).first()).toBeEnabled({timeout:30000});
  const chosen=chords.nth(Math.floor(await chords.count()/2)),id=await chosen.getAttribute('data-chord-id'),part=await chosen.getAttribute('data-start');let from=0;
  const begin=async()=>{await chosen.click();await expect(playing).toContainText('播放中',{timeout:60000});from=part===null?played.score!.chords.find(c=>c.id===id)!.start:Number(part);};

  const judgeChords=(taken:ReturnType<typeof takeOutChords>,heard:Stereo,rate:number,at:number,speed:number,say:(t:string)=>void,wrong:(t:string)=>void)=>{
    say(`${taken.chords.length} chords, at most ${ms(Math.max(0,...taken.chords.map(c=>Math.abs(c.late))))} off, volume ${taken.volume.toFixed(3)}`);
    if(!taken.chords.length)wrong('no chord was heard');
    for(const c of taken.chords){if(c.level<.5)wrong(`the chord at ${c.time.toFixed(2)} s is missing`);else if(Math.abs(c.late)>15)wrong(`the chord at ${c.time.toFixed(2)} s sounds ${ms(c.late)} off`);}
    for(const d of differences(taken.rest,heard,rate))wrong(`something else is heard, or missing, at ${(at+d.from*speed).toFixed(2)}–${(at+d.to*speed).toFixed(2)} s (${Math.round(d.share*100)}%)`);
  };

  await step('original and guitar',async(say,wrong)=>{
    const h=await record(begin,pause),{sound,frame}=fromFirstSound(h),length=sound[0].length/h.rate,early=Math.max(0,from-2);
    const original=takeOutOriginal(sound,await ear.original(early,from+length+3),h.rate,early);
    expect(original.gain,'volume of the original').toBeGreaterThan(.4);
    const taken=takeOutChords(original.rest,h.rate,original.at,written.events,{from,to:song.duration,speed:1});
    judgeChords(taken,sound,h.rate,original.at,1,say,wrong);
    // The chord that lights up on the page against the sound at that moment.
    const songAt=(clock:number)=>original.at+(clock*h.rate-frame)/h.rate,seen:number[]=[];let last='';
    for(const s of h.shown){if(s.chord&&last&&s.chord!==last&&s.start>from)seen.push((songAt(s.clock)-s.start)*1000);if(s.chord)last=s.chord;}
    if(seen.length){say(`a chord lights up ${ms(middle(seen))} after its sound (at most ${ms(Math.max(...seen))})`);if(Math.abs(middle(seen))>120)wrong(`the page and the sound are ${ms(middle(seen))} apart`);}
    const over=clipped(sound);say(`loudest ${loudest(sound).toFixed(2)} of 1`);if(over)wrong(`${over} samples are too loud for the speakers`);
  });
  await step('at 75% speed',async(say,wrong)=>{
    await page.getByLabel('播放速度',{exact:true}).selectOption('0.75');
    try{
      let h=await record(begin,pause);
      // On a busy computer the app starts further on in the song, to stay on time. That has a test of its own; here the usual start is wanted.
      for(let turn=0;turn<5&&(await ear.lead()??1)<.006;turn++){notes.push('recorded again: the page was too busy to start at once');h=await record(begin,pause);}
      const {sound}=fromFirstSound(h),length=sound[0].length/h.rate,early=Math.max(0,Math.floor(from)-2),source=await ear.original(early,from+SECONDS+5);
      // The app starts on a whole sample, up to one later than asked. Which pieces it joins depends on that, so the closest start is used.
      const tries=[0,.15,.3,.45,.6,.74].map(late=>{const next=createStretcher(source,h.rate,.75,from-early+late/h.rate,from-early+SECONDS*.75+2),slow=next(Math.round((SECONDS+2)*h.rate))!;return takeOutOriginal(sound,[slow[0],slow[1]??slow[0]],h.rate);});
      const rest=(o:typeof tries[number])=>loudness(o.rest[0])+loudness(o.rest[1]),original=tries.reduce((a,b)=>rest(b)<rest(a)?b:a),at=from+original.at*.75;expect(original.gain,'volume of the original').toBeGreaterThan(.4);
      judgeChords(takeOutChords(original.rest,h.rate,at,written.events,{from,to:song.duration,speed:.75}),sound,h.rate,at,.75,say,wrong);
      const kept=sound.map((ch,c)=>Float32Array.from(ch,(v,i)=>v-original.rest[c][i])) as Stereo,places=placesInSong(kept,source,h.rate,early,at,.75);
      say(`${places.length} moments of the slowed original, middle ${ms(middle(places))}, furthest ${ms(Math.max(0,...places.map(Math.abs)))} from their place`);
      if(places.length<10)wrong('too little of the slowed original could be recognised');if(Math.abs(middle(places))>15)wrong(`the slowed original is ${ms(middle(places))} from its place`);
    }finally{await page.getByLabel('播放速度',{exact:true}).selectOption('1');}
  });
  await step('both volumes at 100%',async(say,wrong)=>{
    const sliders=['原曲音量','和弦／根音音量'].map(name=>page.getByLabel(name,{exact:true})),usual=await Promise.all(sliders.map(s=>s.inputValue()));for(const s of sliders)await s.fill('1');
    try{const {sound}=fromFirstSound(await record(begin,pause,5),0),over=clipped(sound);say(`loudest ${loudest(sound).toFixed(2)} of 1`);if(over)wrong(`${over} samples are too loud for the speakers`);}
    finally{for(const [i,s] of sliders.entries())await s.fill(usual[i]);}
  });
  if(await page.locator('.notation-sheet .notation-measure').count())await step('jianpu',async(say,wrong)=>{
    const empty=page.getByRole('button',{name:/^填寫 Bar \d+ 簡譜$/}),name=(await empty.nth(Math.floor(await empty.count()/2)).getAttribute('aria-label'))!.match(/Bar \d+/)![0],text=tuneFor(await beatsOf(page,name));
    await page.getByRole('button',{name:`填寫 ${name} 簡譜`,exact:true}).click();const box=page.getByRole('textbox',{name:`${name} 簡譜`,exact:true});await box.fill(text);
    try{
      const listen=()=>record(async()=>{await page.getByRole('button',{name:`試聽 ${name} 簡譜`,exact:true}).click({timeout:10000});await expect(playing).toContainText('播放中',{timeout:30000});},async()=>{await expect(playing).toContainText('已暫停',{timeout:15000});},5);
      let h=await listen();
      // The recorder wakes with the first sound of a page and can miss its first moments: then the recording begins at full volume.
      if(Math.abs(h.left[0])>1e-3||loudness(h.left,0,Math.round(.005*h.rate))>.02){notes.push('recorded again: the recorder woke after the first note had begun');h=await listen();}
      const {sound}=fromFirstSound(h,0),starts=tonesIn(sound,h.rate),number=Number(name.slice(4)),clock=played.score!.beats.filter(b=>b.measure===number).map(b=>b.time),after=played.score!.beats.find(b=>b.time>clock.at(-1)!)?.time??2*clock.at(-1)!-clock.at(-2)!;
      // Each beat as long as it is in this bar.
      const edges=[...clock,after],place=(beat:number)=>edges[Math.floor(beat)]+(beat%1)*(edges[Math.floor(beat)+1]-edges[Math.floor(beat)]),due=parseJianpuBar(text,clock.length).notes.map(n=>place(n.start));
      const pitches=starts.map((s,i)=>pitchIn(sound,h.rate,s+.02,Math.min((starts[i+1]??s+.2),s+.2)-.02)),steps=pitches.map(p=>p-pitches[0]),off=starts.map((s,i)=>(s-starts[0]-(due[i]-due[0]))*1000);
      say(`steps ${steps.join(' ')}, ${ms(Math.max(...off.map(Math.abs)))} off at most`);
      if(steps.join()!=='0,2,4,5,7,9,0')wrong(`heard the steps ${steps.join(' ')} instead of 0 2 4 5 7 9 0`);else if(Math.max(...off.map(Math.abs))>15)wrong('the lengths are not as written');
    }finally{await box.press('Escape');}
  });
  await step('beat clicks',async(say,wrong)=>{
    await page.getByRole('group',{name:'拍格',exact:true}).getByRole('button',{name:/^(設定|調整)拍格$/}).click();
    const offer=page.getByRole('group',{name:'建議拍格',exact:true}),listen=await offer.count()?offer.getByRole('button',{name:'試聽建議',exact:true}):page.getByRole('button',{name:'播放循環',exact:true});
    const h=await record(async()=>{await listen.click();await expect(page.getByLabel('目前拍子')).toBeVisible();},async()=>{await page.getByRole('button',{name:'停止',exact:true}).click();},12);
    const field=async(label:string)=>Number(await page.getByLabel(label,{exact:true}).inputValue()),grid={bpm:await field('速度（每分鐘拍數）'),anchor:await field('第一拍（秒）'),beatsPerBar:Number(await page.locator('.beat-grid-page select').first().inputValue())};
    const {sound}=fromFirstSound(h),rate=h.rate,cut=(a:number,b:number)=>sound.map(ch=>ch.slice(Math.round(a*rate),Math.round(b*rate))) as Stereo,size=8,shown=(await page.locator('.metronome-loop').innerText()).match(/(\d+):([\d.]+)–/)!,loop=Number(shown[1])*60+Number(shown[2]),near=Math.max(0,loop-1),source=await ear.original(near,loop+size+2);
    // Eight seconds go round. The part before and the part after the turn are each found in the song by themselves.
    const first=takeOutOriginal(cut(0,1),source,rate,near),later=takeOutOriginal(cut(size,size+1),source,rate,near);let turn=size;
    expect(first.gain,'volume of the original').toBeGreaterThan(.4);say(`after one round the original is ${ms((later.at-first.at)*1000)} from where it was`);if(Math.abs(later.at-first.at)>.002)wrong('the loop does not come back to the same place');
    turn=loop+size-first.at;if(first.at<loop-.01||turn<0)wrong(`the loop starts at ${loop} s but ${first.at.toFixed(2)} s was heard`);
    const before=turn-.05,heard:{time:number;strong:boolean}[]=[];
    for(const [a,b] of [[0,before],[turn+.05,Math.min(turn+size-.05,sound[0].length/rate)]])if(b-a>1){const part=takeOutOriginal(cut(a,b),source,rate,near);for(const c of clicksIn(part.rest,rate))heard.push({time:part.at+c.at,strong:c.strong});}
    const beats=buildGridBeats(grid,song.duration),off=heard.map(c=>{const b=beats.reduce((x,y)=>Math.abs(y.time-c.time)<Math.abs(x.time-c.time)?y:x);return {ms:(c.time-b.time)*1000,right:(b.beat===1)===c.strong};}),expected=(before+Math.min(size-.1,sound[0].length/rate-turn-.05))*grid.bpm/60;
    say(`${heard.length} clicks, at most ${ms(Math.max(0,...off.map(o=>Math.abs(o.ms))))} from the beat`);
    if(Math.abs(heard.length-expected)>2.5)wrong(`${heard.length} clicks were heard where about ${expected.toFixed(0)} belong`);
    for(const [i,o] of off.entries()){if(Math.abs(o.ms)>15)wrong(`a click at ${heard[i].time.toFixed(2)} s is ${ms(o.ms)} from the beat`);else if(!o.right)wrong(`the click at ${heard[i].time.toFixed(2)} s has the wrong accent`);}
  });
  return {notes,problems};
}
