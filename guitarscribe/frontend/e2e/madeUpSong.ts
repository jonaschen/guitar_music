import type {Page} from '@playwright/test';
import type {GuitarEvent} from './listening';

// A made-up song for tests that listen: loud, never the same twice, so its place in the song can be told from its sound.
export const RATE=44100,SECONDS=48;
/** A loud, made-up recording: a changing bass and tune with drums on every beat, up to full scale. */
export function song(){
  const x=new Float32Array(RATE*SECONDS);let seed=7,top=0;const noise=()=>(seed=seed*16807%2147483647)/1073741824-1;
  const bass=[82.4,110,98,73.4,123.5,87.3,92.5],tune=[330,392,440,494,349,587,311,415,523];
  for(let i=0;i<x.length;i++){const t=i/RATE,beat=t%.5,b=bass[Math.floor(t/.5)*3%7],m=tune[Math.floor(t/.25)*5%9];
    x[i]=.35*Math.sin(2*Math.PI*b*t)+.2*Math.sin(2*Math.PI*m*t)+.6*Math.exp(-beat*18)*Math.sin(2*Math.PI*62*beat)+.25*Math.exp(-beat*60)*noise();top=Math.max(top,Math.abs(x[i]));}
  return x.map(v=>v/top);
}
export function wav(){
  const x=song(),b=Buffer.alloc(44+x.length*2);b.write('RIFF');b.writeUInt32LE(36+x.length*2,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);
  b.writeUInt32LE(RATE,24);b.writeUInt32LE(RATE*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(x.length*2,40);x.forEach((v,i)=>b.writeInt16LE(Math.round(v*32767),44+i*2));return b;
}
const names=['C','G','Am','F'],shapes=[[48,52,55,60,64,67],[43,47,50,55,59,67],[45,52,57,60,64,69],[41,48,53,57,60,65]];
export const events:GuitarEvent[]=Array.from({length:SECONDS/2},(_,i)=>({id:'e'+i,track:'guitar',start:i*2,end:i*2+2,sustain_end:i*2+2,pitches:shapes[i%4],pitch_offsets:shapes[i%4].map((_,k)=>k*.012),pitch_velocities:shapes[i%4].map(()=>118),velocity:118,source_id:'c'+i,stroke:'D'} as unknown as GuitarEvent));
const key={key:'C',mode:'major'};
export const score={
  schema_version:'1.0',song:{title:'Loud test',source_type:'local',duration_seconds:SECONDS},analysis:{...key,bpm:120,time_signature:'4/4',capo:0,confidence:1,warnings:[]},
  key_context:{source:key,target:key,shape:key,sounding:key,transpose_semitones:0,accidental_preference:'auto',audio_matches_notation:true},
  guitar:{tuning:[40,45,50,55,59,64],tuning_name:'EADGBE',capo:0,max_capo:8,max_fret:15,handedness:'right',difficulty:'beginner',tab_preference:'balanced'},
  beats:Array.from({length:SECONDS*2},(_,i)=>({time:i*.5,beat:i%4+1,measure:Math.floor(i/4)+1,confidence:1})),
  chords:events.map((e,i)=>({id:'c'+i,start:e.start,end:e.end,symbol:names[i%4],confidence:1,origin:'model',edited:false,voicing_id:null,available_voicings:[]})),
  melody:[],rhythm:{subdivision:8,pattern_id:'',display:['D',null,'D','U'],confidence:1,label:'test'},provenance:{beat_engine:'test',chord_engine:'test',melody_engine:'test',parameters:{}}};
/** What the service would answer for this song, or undefined for anything it does not have. Open /?job=loud-job. */
export function answer(path:string):{json:unknown}|{wav:true}|undefined{
  const p=path.split('?')[0];
  if(p.endsWith('/api/v1/capabilities'))return {json:{melody_available:false,youtube_enabled:true}};
  if(p.endsWith('/api/v1/jobs/loud-job'))return {json:{id:'loud-job',status:'completed',progress:100,artifacts:['source'],score}};
  if(p.endsWith('/api/v1/jobs/loud-job/audio'))return {wav:true};
  if(/\/revisions\/[^/]+\/history$/.test(p)||p.endsWith('/rhythm-patterns'))return {json:[]};
  if(p.endsWith('/revisions'))return {json:{revision_id:'auto-saved'}};
  if(p.endsWith('/scores/playback/manifest')||p.endsWith('/scores/audition-playback'))return {json:{revision:'loud',duration_seconds:SECONDS,bpm:120,time_signature:'4/4',events}};
}
/** Answers the page as if the song had been analysed. */
export async function serveSong(page:Page,beatsPerBar=4){
  const own=beatsPerBar===4?score:{...score,analysis:{...score.analysis,time_signature:`${beatsPerBar}/4`},beats:score.beats.map((b,i)=>({...b,beat:i%beatsPerBar+1,measure:Math.floor(i/beatsPerBar)+1}))};
  await page.route('**/backend/**',r=>{const a=answer(r.request().url());if(a&&'json' in a&&/\/jobs\/loud-job$/.test(new URL(r.request().url()).pathname))return r.fulfill({json:{...a.json as object,score:own}});return !a?r.fallback():'wav' in a?r.fulfill({body:wav(),contentType:'audio/wav'}):r.fulfill({json:a.json});});
}
