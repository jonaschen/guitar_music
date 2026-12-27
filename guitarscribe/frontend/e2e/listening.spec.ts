import {expect,test} from '@playwright/test';
import {chordSound,clicksIn,clipped,differences,takeOutChords,takeOutOriginal,type GuitarEvent,type Stereo,recordSound} from './listening';

// The checking tool itself: it must pass sound that is right and find sound that was spoiled on purpose.
const RATE=16000;
function band(seconds:number):Stereo{
  let seed=7;const random=()=>((seed=seed*1103515245+12345&0x7fffffff)/0x7fffffff)*2-1;
  const l=new Float32Array(seconds*RATE),r=new Float32Array(l.length);let slow=0;
  for(let i=0;i<l.length;i++){const t=i/RATE,beat=Math.exp(-8*(t%.47));slow+=.15*(random()-slow);const hum=.12*Math.sin(2*Math.PI*(110+20*Math.floor(t/.94%5))*t);l[i]=.5*slow+.3*beat*random()+hum;r[i]=.4*slow+.2*beat*random()+hum;}
  return [l,r];
}
const chord=(id:string,start:number,end:number,pitches=[48,52,55,60],stroke='D')=>({id,track:'guitar',start,end,sustain_end:end,pitches,pitch_offsets:pitches.map((_,i)=>i*.012),pitch_velocities:pitches.map(()=>96),velocity:96,stroke,source_id:id}) as unknown as GuitarEvent;
const EVENTS=[chord('a',10,11),chord('b',11,12,[45,52,57,60]),chord('c',12,12.5,[41,48,53,57],'U'),chord('d',12.5,14,[43,50,55,59]),chord('e',14,16)];
const FROM=10,SECONDS=5,SONG=band(30);
type Spoil={late?:Record<string,number>;missing?:string[];gap?:[number,number];loud?:number;speed?:number;shift?:number};
/** What the player hears from song time 10: the original at .45 and the chords at .24, unless spoiled. */
function play({late={},missing=[],gap,loud=1,shift=.3}:Spoil={}):Stereo{
  const n=SECONDS*RATE,first=FROM*RATE;
  const out=[0,1].map(c=>Float32Array.from({length:n},(_,i)=>.45*(SONG[c][first+i]*(1-shift)+SONG[c][first+i+1]*shift))) as Stereo;
  if(gap)for(const ch of out)ch.fill(0,gap[0]*RATE,gap[1]*RATE);
  for(const e of EVENTS){if(missing.includes(e.id))continue;const made=chordSound(e,RATE,FROM,{from:FROM,to:30,speed:1})!,at=made.at+Math.round((late[e.id]??0)*RATE);made.sound.forEach((v,i)=>{for(const ch of out)if(at+i<n)ch[at+i]+=.24*v;});}
  for(const ch of out)for(let i=0;i<n;i++)ch[i]*=loud;
  return out;
}
const listen=(heard:Stereo)=>{const original=takeOutOriginal(heard,[SONG[0].slice(8*RATE,20*RATE),SONG[1].slice(8*RATE,20*RATE)],RATE,8);const chords=takeOutChords(original.rest,RATE,original.at,EVENTS,{from:FROM,to:30,speed:1});return {original,...chords,wrong:differences(chords.rest,heard,RATE)};};

test('PBI-16c good sound: the original is where it should be, every chord is on time, and nothing is left over',()=>{
  const heard=play(),{original,volume,chords,wrong}=listen(heard);
  expect(original.at).toBeCloseTo(FROM+.3/RATE,4);expect(original.gain).toBeCloseTo(.45,1);expect(volume).toBeCloseTo(.24,1);
  expect(chords.map(c=>c.id)).toEqual(['a','b','c','d','e']);
  for(const c of chords){expect(Math.abs(c.late),JSON.stringify(c)).toBeLessThan(2);expect(c.level,JSON.stringify(c)).toBeGreaterThan(.85);}
  expect(wrong).toEqual([]);expect(clipped(heard)).toBe(0);
});
test('PBI-16c a chord 60 ms late, one 25 ms early, and one that is missing are named; the others stay right',()=>{
  const {chords}=listen(play({late:{b:.06,d:-.025},missing:['c']})),of=(id:string)=>chords.find(c=>c.id===id)!;
  expect(of('b').late).toBeGreaterThan(55);expect(of('b').late).toBeLessThan(65);expect(of('d').late).toBeGreaterThan(-30);expect(of('d').late).toBeLessThan(-20);
  expect(of('c').level).toBeLessThan(.4);for(const id of ['a','e']){expect(Math.abs(of(id).late),id).toBeLessThan(5);expect(of(id).level,id).toBeGreaterThan(.7);}
});
test('PBI-16c a break of 40 ms and too loud a sound are found where they are',()=>{
  const {wrong}=listen(play({gap:[2.2,2.24]}));expect(wrong.some(w=>w.from<2.24&&w.to>2.2),JSON.stringify(wrong)).toBe(true);
  for(const w of wrong)expect(w.from>2.1&&w.to<2.34,JSON.stringify(wrong)).toBe(true);
  expect(clipped(play({loud:6}))).toBeGreaterThan(0);
});
test('PBI-16c beat clicks over the original are found to the millisecond, with the first beat of the bar told apart',()=>{
  const heard=play({missing:EVENTS.map(e=>e.id)}),beats=[.2,.7,1.21,1.7,2.2,2.7];
  beats.forEach((b,k)=>{const strong=k%4===0,at=Math.round(b*RATE),hz=strong?1440:880,top=.18*(strong?.3:.2),end=strong?.07:.045;
    for(let i=0;i<end*RATE;i++){const t=i/RATE,v=(t<.002?top*t/.002:top*(1e-5/top)**((t-.002)/(end-.002)))*Math.sin(2*Math.PI*hz*t);for(const ch of heard)ch[at+i]+=v;}});
  const found=clicksIn(takeOutOriginal(heard,[SONG[0].slice(8*RATE,20*RATE),SONG[1].slice(8*RATE,20*RATE)],RATE,8).rest,RATE);
  expect(found.map(c=>c.strong)).toEqual([true,false,false,false,true,false]);found.forEach((c,i)=>expect(Math.abs(c.at-beats[i]),JSON.stringify(found)).toBeLessThan(.003));
});
test('PBI-16e the recorder keeps every sample while the page is too busy to listen, as on a shared CI machine',async({page})=>{
  test.setTimeout(60000);await page.route('**/quiet.html',r=>r.fulfill({contentType:'text/html',body:'<h1>quiet</h1>'}));const ear=await recordSound(page);await page.goto('/quiet.html');
  await page.evaluate(async()=>{const c=new AudioContext(),osc=c.createOscillator(),gain=c.createGain();await c.resume();gain.gain.value=.5;osc.frequency.value=441;osc.connect(gain).connect(c.destination);osc.start();
    // Uneven stretches in which nothing else can run, one to several times as long as a block of the recorder.
    let k=0;const work=()=>{const until=performance.now()+[250,620,90,430,900][k++%5];while(performance.now()<until);setTimeout(work,60);};setTimeout(work,300);});
  await ear.start();await page.waitForTimeout(4000);const {left,rate}=await ear.stop();
  expect(left.length/rate).toBeGreaterThan(3);
  // Nothing doubled or left out where the pieces meet: an even tone never jumps.
  const from=left.findIndex(v=>v!==0),step=2*Math.PI*441/rate*.5*1.02;let jump=0;for(let i=from+1;i<left.length;i++)jump=Math.max(jump,Math.abs(left[i]-left[i-1]));expect(jump).toBeLessThan(step);
});
