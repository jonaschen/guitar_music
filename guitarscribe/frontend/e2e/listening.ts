// PBI-16c: record what the app sends to the speakers and compare it with what should be heard.
// The recording is taken apart: heard = original recording + every written chord + the rest. The rest must be next to nothing.
import type {Page} from '@playwright/test';
import {pluckedSamples} from '../src/pluckedTone';
import type {PlaybackManifest} from '../src/types';

export type GuitarEvent=PlaybackManifest['events'][number];
/** One unbroken stretch of sound. `frame` is the audio clock, in samples, at its first sample. */
export type Heard={rate:number;frame:number;left:Float32Array;right:Float32Array;lost:number};
export type Stereo=[Float32Array,Float32Array];

const mono=([l,r]:Stereo)=>Float32Array.from(l,(v,i)=>(v+r[i])/2);
const energy=(x:Float32Array,from=0,to=x.length)=>{let sum=0;for(let i=Math.max(0,from);i<Math.min(to,x.length);i++)sum+=x[i]*x[i];return sum;};
export const loudness=(x:Float32Array,from=0,to=x.length)=>Math.sqrt(energy(x,from,to)/Math.max(1,Math.min(to,x.length)-Math.max(0,from)));

function fft(re:Float64Array,im:Float64Array){
  const n=re.length;
  for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){[re[i],re[j]]=[re[j],re[i]];[im[i],im[j]]=[im[j],im[i]];}}
  for(let size=2;size<=n;size*=2){const half=size/2,angle=-2*Math.PI/size;
    for(let k=0;k<half;k++){const c=Math.cos(angle*k),s=Math.sin(angle*k);
      for(let i=k;i<n;i+=size){const j=i+half,x=re[j]*c-im[j]*s,y=re[j]*s+im[j]*c;re[j]=re[i]-x;im[j]=im[i]-y;re[i]+=x;im[i]+=y;}}}
}
/** How alike `part` is to `whole` when it starts at each sample of `whole`: 1 is the same sound at any volume. */
function likeness(part:Float32Array,whole:Float32Array){
  let n=1;while(n<part.length+whole.length)n*=2;
  const a=new Float64Array(n),b=new Float64Array(n),ai=new Float64Array(n),bi=new Float64Array(n);a.set(whole);b.set(part);fft(a,ai);fft(b,bi);
  for(let i=0;i<n;i++){const re=a[i]*b[i]+ai[i]*bi[i],im=ai[i]*b[i]-a[i]*bi[i];a[i]=re;ai[i]=-im;}
  fft(a,ai);const own=energy(part),count=whole.length-part.length+1,out=new Float32Array(Math.max(0,count));let around=energy(whole,0,part.length);
  for(let i=0;i<count;i++){out[i]=around>1e-9&&own>1e-9?a[i]/n/Math.sqrt(around*own):0;around+=(whole[i+part.length]??0)**2-whole[i]**2;}
  return out;
}

/**
 * Finds the original recording inside the sound and takes it out. `at` is the song time, in seconds, of the first sample heard.
 * The position is found from the sound alone. The two neighbouring samples used allow for a start between two samples.
 */
export function takeOutOriginal(heard:Stereo,original:Stereo,rate:number,originalFrom=0){
  const whole=mono(original),found=likeness(mono(heard),whole);let best=0;
  for(let i=1;i<found.length;i++)if(found[i]>found[best])best=i;
  let lag=best,score=-1,fit={a:0,b:0};
  for(const start of [best-1,best]){if(start<0)continue;
    // Least squares for heard ≈ a·x[n] + b·x[n+1], both channels together.
    let xx=0,xy=0,yy=0,hx=0,hy=0,hh=0;
    for(const c of [0,1])for(let i=0,h=heard[c],o=original[c];i<h.length;i++){const x=o[start+i]??0,y=o[start+i+1]??0;xx+=x*x;xy+=x*y;yy+=y*y;hx+=h[i]*x;hy+=h[i]*y;hh+=h[i]*h[i];}
    const det=xx*yy-xy*xy;if(det<=1e-12)continue;const a=(hx*yy-hy*xy)/det,b=(hy*xx-hx*xy)/det,explained=(a*hx+b*hy)/hh;
    if(explained>score){score=explained;lag=start;fit={a,b};}
  }
  const gain=fit.a+fit.b,rest=heard.map((h,c)=>Float32Array.from(h,(v,i)=>v-fit.a*(original[c][lag+i]??0)-fit.b*(original[c][lag+i+1]??0))) as Stereo;
  return {at:originalFrom+(lag+(gain?fit.b/gain:0))/rate,gain,likeness:found[best]??0,rest};
}

/** WebAudio's high shelf at 1200 Hz, as the app colours up and down strokes. */
function shelf(x:Float32Array,db:number,rate:number){
  if(!db)return x;const A=10**(db/40),w=2*Math.PI*1200/rate,c=Math.cos(w),alpha=Math.sin(w)/2*Math.SQRT2,k=2*Math.sqrt(A)*alpha;
  const b0=A*(A+1+(A-1)*c+k),b1=-2*A*(A-1+(A+1)*c),b2=A*(A+1+(A-1)*c-k),a0=A+1-(A-1)*c+k,a1=2*(A-1-(A+1)*c),a2=A+1-(A-1)*c-k;
  const out=new Float32Array(x.length);let x1=0,x2=0,y1=0,y2=0;
  for(let i=0;i<x.length;i++){const y=(b0*x[i]+b1*x1+b2*x2-a1*y1-a2*y2)/a0;x2=x1;x1=x[i];y2=y1;y1=y;out[i]=y;}
  return out;
}
const strings=new Map<string,Float32Array>();
const string=(midi:number,rate:number)=>{const key=`${midi}@${rate}`;let s=strings.get(key);if(!s)strings.set(key,s=pluckedSamples(midi,rate));return s;};
export type Playing={from:number;to:number;speed:number};
/** One written chord as it should sound, at full volume. `at` is its first sample, counted from song time `zero`. */
export function chordSound(event:GuitarEvent,rate:number,zero:number,playing:Playing){
  const ends=Math.min(event.sustain_end??event.end,playing.to);if(ends<=playing.from||event.start>=playing.to)return null;
  const place=(time:number)=>(time-zero)/playing.speed*rate,at=Math.round(place(Math.max(event.start,playing.from))),stop=place(ends),out=new Float32Array(Math.max(0,Math.ceil(stop+.29*rate)-at));
  event.pitches.forEach((midi,i)=>{
    const onset=event.start+(event.pitch_offsets[i]??i*.012),begin=place(Math.max(onset,playing.from)),age=Math.max(0,(playing.from-onset)/playing.speed)*rate;
    const level=(event.pitch_velocities[i]??event.velocity)/127/Math.sqrt(event.pitches.length),s=string(midi,rate);if(begin>=stop)return;
    for(let n=Math.max(0,Math.ceil(begin-at));n<out.length;n++){
      const t=n+at-begin,p=Math.floor(t+age),part=t+age-p;if(p+1>=s.length)break;
      const after=(n+at-stop)/rate,volume=(age>0?Math.min(1,t/rate/.008):1)*(after<=0?level:after<.28?level*(1e-5/level)**(after/.28):0);
      out[n]+=volume*(s[p]*(1-part)+s[p+1]*part);
    }
  });
  return {at,sound:shelf(out,event.stroke==='U'?4:event.stroke==='D'?-3:0,rate)};
}

export type HeardChord={id:string;time:number;/** Milliseconds after its written time; negative is early. */late:number;/** 1 is the usual volume of the chords in this recording. */level:number};
/**
 * Takes the written chords out of what is left without the original. Each chord is judged by itself: how late, and how loud.
 * Chords in the last 0.3 s are not judged; there is too little of them to hear.
 */
export function takeOutChords(rest:Stereo,rate:number,zero:number,events:GuitarEvent[],playing:Playing){
  const sound=mono(rest),length=sound.length,span=Math.round(.3*rate),reach=Math.round(.08*rate),step=Math.max(1,Math.round(rate/4000));
  const chords=events.filter(e=>e.track==='guitar').flatMap(event=>{const made=chordSound(event,rate,zero,playing);return made&&made.at<length&&made.at+made.sound.length>0?[{event,...made,shift:0,volume:0}]:[];});
  const add=(into:Float32Array,c:typeof chords[number],shift:number,volume:number)=>{for(let i=Math.max(0,-c.at-shift);i<c.sound.length&&c.at+shift+i<length;i++)into[c.at+shift+i]+=volume*c.sound[i];};
  // In turn, each chord is fitted to what the others leave over, at the time and volume that suit it best.
  const left=Float32Array.from(sound),alone=(c:typeof chords[number],shift:number)=>{let hit=0,size=0;for(let i=Math.max(0,-c.at-shift);i<Math.min(span,c.sound.length)&&c.at+shift+i<length;i++){hit+=left[c.at+shift+i]*c.sound[i];size+=c.sound[i]**2;}return size>1e-9?{fit:hit/Math.sqrt(size),volume:hit/size}:{fit:0,volume:0};};
  for(let turn=0;turn<4;turn++)for(const c of chords){
    add(left,c,c.shift,c.volume);let best=0,found=alone(c,0);const look=(s:number)=>{const v=alone(c,s);if(v.fit>found.fit){found=v;best=s;}};
    // A chord that was already ringing has no start to time.
    if(c.event.start>=playing.from){for(let s=-reach;s<=reach;s+=step)look(s);const near=best;for(let s=near-step+1;s<near+step;s++)look(s);}
    c.shift=best;c.volume=Math.max(0,found.volume);add(left,c,c.shift,-c.volume);
  }
  const judged=chords.filter(c=>c.at>=0&&c.at+span<length&&c.event.start>=playing.from),volumes=judged.map(c=>c.volume).sort((x,y)=>x-y),volume=volumes[Math.floor(volumes.length*.7)]??0;
  const strict=new Float32Array(length);for(const c of chords)add(strict,c,0,volume);
  return {volume,chords:judged.map(c=>({id:c.event.id,time:c.event.start,late:c.shift/rate*1000,level:volume>0?c.volume/volume:0})) as HeardChord[],rest:rest.map(ch=>Float32Array.from(ch,(v,i)=>v-strict[i])) as Stereo};
}

/** Stretches, in seconds from the first sample, where what should be there and what is there differ by more than `share`. */
export function differences(rest:Stereo,heard:Stereo,rate:number,share=.1,floor=.003){
  const span=Math.round(.02*rate),out:{from:number;to:number;share:number}[]=[],a=mono(rest),b=mono(heard),usual=loudness(b);
  for(let i=0;i+span<=a.length;i+=span){
    const left=loudness(a,i,i+span),here=left/Math.max(loudness(b,i,i+span),usual*.5,1e-9);if(left<floor||here<share)continue;
    const last=out.at(-1);if(last&&i/rate-last.to<.021){last.to=(i+span)/rate;last.share=Math.max(last.share,here);}else out.push({from:i/rate,to:(i+span)/rate,share:here});}
  return out;
}
/** The loudest sample; 1 is all the speakers can reproduce. */
export const loudest=(heard:Stereo)=>Math.max(...heard.map(ch=>ch.reduce((m,v)=>Math.max(m,Math.abs(v)),0)));
/** Samples the speakers cannot reproduce: louder than full scale. */
export const clipped=(heard:Stereo)=>heard.reduce((sum,ch)=>sum+ch.reduce((n,v)=>n+(Math.abs(v)>1?1:0),0),0);

/** Beat clicks: a short tone at 1440 Hz (first beat) or 880 Hz that starts out of near silence. Seconds from the first sample. */
export function clicksIn(rest:Stereo,rate:number){
  const x=mono(rest),hop=Math.round(.001*rate),span=Math.round(.012*rate),tone=(hz:number,from:number)=>{let c=0,s=0;for(let i=0;i<span;i++){const v=x[from+i]??0,w=.5-.5*Math.cos(2*Math.PI*i/span);c+=v*w*Math.cos(2*Math.PI*hz*i/rate);s+=v*w*Math.sin(2*Math.PI*hz*i/rate);}return Math.hypot(c,s)*4/span;};
  const out:{at:number;strong:boolean;level:number}[]=[],high:number[]=[],low:number[]=[];
  for(let i=0;i+span<x.length;i+=hop){high.push(tone(1440,i));low.push(tone(880,i));}
  const both=high.map((v,i)=>Math.max(v,low[i])),top=Math.max(...both,1e-9);
  for(let i=1;i<both.length-1;i++){if(both[i]<top*.25||both[i]<both[i-1]||both[i]<=both[i+1]||Math.max(...both.slice(Math.max(0,i-60),i+61))>both[i])continue;
    // The start: where the sound first reaches a tenth of its peak.
    const from=i*hop,peak=x.slice(Math.max(0,from-span),from+span).reduce((m,v)=>Math.max(m,Math.abs(v)),0);let first=Math.max(0,from-span);while(first<from+span&&Math.abs(x[first])<peak*.1)first++;
    out.push({at:first/rate,strong:high[i]>low[i],level:both[i]});}
  return out;
}

/**
 * Must be called before the page opens. Everything a page connects to the speakers is recorded as well, together with a
 * track that carries the audio clock, so sound the recorder missed on a busy computer is not taken for a fault of the app.
 * A reader only works while the page has a moment to spare. So there are four, each hearing the same sound half a second
 * later than the one before: what one misses, another still gets, and the clock tells where each piece belongs.
 */
export async function recordSound(page:Page){
  await page.addInitScript(()=>{
    const w=window as any,sound=w.__sound={on:false,until:new Map<AudioContext,number>(),since:new Map<AudioContext,number>(),contexts:[] as AudioContext[],blocks:[] as any[],shown:[] as any[],original:null as AudioBuffer|null,context:null as AudioContext|null,lead:null as number|null};
    const begin=AudioBufferSourceNode.prototype.start;AudioBufferSourceNode.prototype.start=function(when=0,...rest:any[]){if(sound.on&&sound.lead===null&&(this.buffer?.duration??0)>.4)sound.lead=when-this.context.currentTime;return (begin as any).call(this,when,...rest);};
    const Native=window.AudioContext,connect=AudioNode.prototype.connect as any,decode=BaseAudioContext.prototype.decodeAudioData as any,taps=new WeakMap<BaseAudioContext,AudioNode>();
    const LOOP=2**20,SIZE=16384,LATER=[0,.5,1,1.5];
    w.AudioContext=class extends Native{constructor(...args:any[]){super(...args);
      const bus=new GainNode(this,{channelCount:2,channelCountMode:'explicit'}),split=new ChannelSplitterNode(this,{numberOfOutputs:2}),all=new ChannelMergerNode(this,{numberOfInputs:3});
      const clock=new AudioBufferSourceNode(this,{loop:true}),ticks=this.createBuffer(1,LOOP,this.sampleRate),data=ticks.getChannelData(0);for(let i=0;i<LOOP;i++)data[i]=i+1;clock.buffer=ticks;
      const begin=(Math.ceil(this.currentTime*this.sampleRate/128)+8)*128,readers=LATER.map(()=>this.createScriptProcessor(SIZE,3,1));
      connect.call(bus,split);connect.call(split,all,0,0);connect.call(split,all,1,1);connect.call(clock,all,0,2);clock.start(begin/this.sampleRate);
      readers.forEach((reader,k)=>{const late=new DelayNode(this,{maxDelayTime:2,delayTime:LATER[k]});connect.call(all,late);connect.call(late,reader);connect.call(reader,this.destination);reader.onaudioprocess=e=>{if(!sound.on)return;const [l,r,c]=[0,1,2].map(k=>e.inputBuffer.getChannelData(k));if(l.some(v=>v!==0))sound.context=this;
        // The recorder can miss 128 samples in the middle of a block when the computer is busy: cut there, so it shows.
        for(let from=0,i=1;i<=c.length;i++){if(i<c.length&&c[i]===c[i-1]%LOOP+1)continue;
          if(c[from]){const frame=begin+c[from]-1,turns=Math.round(((e.playbackTime-LATER[k])*this.sampleRate-frame)/LOOP);const at=frame+turns*LOOP,skip=Math.max(0,(sound.since.get(this)??0)-at);
            // What was still on its way from before the start does not belong to this recording.
            if(skip<i-from)sound.blocks.push({context:this,frame:at+skip,l:l.slice(from+skip,i),r:r.slice(from+skip,i)});}from=i;}};});sound.contexts.push(this);
      taps.set(this,bus);(this as any).__keep=[readers,clock];}};
    AudioNode.prototype.connect=function(this:AudioNode,to:any,...rest:any[]){const bus=to instanceof AudioDestinationNode?taps.get(this.context):undefined;if(bus)connect.call(this,bus);return connect.call(this,to,...rest);} as any;
    BaseAudioContext.prototype.decodeAudioData=async function(this:BaseAudioContext,...args:any[]){const buffer=await decode.apply(this,args);/* The low-frequency picture decodes its own copy, at another rate, in an offline context. */if(!(this instanceof OfflineAudioContext)&&buffer.duration>5)sound.original=buffer;return buffer;} as any;
    const watch=()=>{if(sound.on&&!sound.until.size&&sound.context){const now=document.querySelector<HTMLElement>('.notation-sheet .current-chord[data-chord-id]');sound.shown.push([sound.context.currentTime,now?.dataset.chordId??'',Number(now?.dataset.start??NaN),document.querySelector('.playback-status')?.textContent??'',Number(document.querySelector('[aria-label="頻譜定位時間"]')?.getAttribute('aria-valuenow')??NaN)]);}requestAnimationFrame(watch);};requestAnimationFrame(watch);
  });
  const text=(value:string)=>{const bytes=Buffer.from(value,'base64');return new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));};
  return {
    start:()=>page.evaluate(()=>{const s=(window as any).__sound;s.blocks=[];s.shown=[];s.lead=null;s.until.clear();for(const c of s.contexts)s.since.set(c,Math.ceil(c.currentTime*c.sampleRate));s.on=true;}),
    /** The longest unbroken stretch, and what the page showed meanwhile. */
    stop:async():Promise<Heard&{shown:Shown[]}>=>{
      // The last reader still has to hear the end.
      await page.evaluate(()=>{const s=(window as any).__sound;for(const c of s.contexts)s.until.set(c,Math.floor(c.currentTime*c.sampleRate));});await page.waitForTimeout(2300);
      const got=await page.evaluate(()=>{const s=(window as any).__sound;s.on=false;let run:any[]=[],best:any[]=[],lost=0;const long=(r:any[])=>r.length?r.at(-1).frame+r.at(-1).l.length-r[0].frame:0,until=s.until.get(s.context)??Infinity;
        for(const b of s.blocks.filter((b:any)=>b.context===s.context).sort((a:any,b:any)=>a.frame-b.frame)){
          const last=run.at(-1),next=last?last.frame+last.l.length:b.frame,to=Math.min(b.l.length,until-b.frame);if(b.frame+to<=next&&(last||to<=0))continue;
          if(b.frame>next){lost+=b.frame-next;run=[];}const from=run.length?next-b.frame:0;run.push({frame:b.frame+from,l:b.l.subarray(from,to),r:b.r.subarray(from,to)});if(long(run)>long(best))best=run;}
        const pack=(k:'l'|'r')=>{const all=new Float32Array(best.reduce((n,b)=>n+b.l.length,0));let at=0;for(const b of best){all.set(b[k],at);at+=b[k].length;}const bytes=new Uint8Array(all.buffer);let out='';for(let i=0;i<bytes.length;i+=32768)out+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(out);};
        const answer={rate:s.context?.sampleRate??0,frame:best[0]?.frame??0,left:pack('l'),right:pack('r'),lost,shown:s.shown};s.blocks=[];return answer;});
      return {...got,left:text(got.left),right:text(got.right),shown:got.shown.map(([clock,chord,start,status,position]:any)=>({clock,chord,start,status,position}))};
    },
    /** How long before its moment the first piece of sound was ready, in seconds. */
    lead:()=>page.evaluate(()=>(window as any).__sound.lead as number|null),
    /** The recording as the app decoded it, for these seconds of the song. */
    original:async(from:number,to:number):Promise<Stereo>=>{
      const got=await page.evaluate(([from,to])=>{const b=(window as any).__sound.original as AudioBuffer;return [0,1].map(c=>{const all=b.getChannelData(Math.min(c,b.numberOfChannels-1)).slice(Math.max(0,Math.round(from*b.sampleRate)),Math.round(to*b.sampleRate)),bytes=new Uint8Array(all.buffer);let out='';for(let i=0;i<bytes.length;i+=32768)out+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(out);});},[from,to]);
      return got.map(text) as Stereo;
    },
  };
}
export type Shown={clock:number;chord:string;start:number;status:string;/** Song time of the cursor on the low-frequency picture. */position:number};

/** The sound from its first audible sample on. `frame` moves with it. */
export function fromFirstSound(heard:Heard,skip=.05):{sound:Stereo;frame:number}{
  let first=0;while(first<heard.left.length&&Math.abs(heard.left[first])<1e-4&&Math.abs(heard.right[first])<1e-4)first++;first+=Math.round(skip*heard.rate);
  return {sound:[heard.left.slice(first),heard.right.slice(first)],frame:heard.frame+first};
}
/**
 * For slowed sound, which is laid down in short pieces: how far each moment is from its place in the song, in milliseconds.
 * Judged against the original itself. Moments that sound alike in several places, or are nearly silent, are left out.
 */
export function placesInSong(sound:Stereo,original:Stereo,rate:number,originalFrom:number,from:number,speed:number){
  const x=mono(sound),whole=mono(original),span=Math.round(.03*rate),reach=Math.round(.12*rate),usual=loudness(x),out:number[]=[];
  for(let i=0;i+span<x.length;i+=Math.round(.1*rate)){
    if(loudness(x,i,i+span)<usual*.4)continue;const middle=(from+(i+span/2)/rate*speed-originalFrom)*rate-span/2,begin=Math.round(middle)-reach;if(begin<0||begin+2*reach+span>whole.length)continue;
    const found=likeness(x.slice(i,i+span),whole.slice(begin,begin+2*reach+span));let best=0;for(let k=1;k<found.length;k++)if(found[k]>found[best])best=k;
    if(found[best]>.97)out.push((begin+best-middle)/rate*1000);
  }
  return out;
}
/** The pitch heard in this stretch, as a MIDI note: the one whose first three overtones carry most. */
export function pitchIn(sound:Stereo,rate:number,from:number,to:number){
  const x=mono(sound).slice(Math.round(from*rate),Math.round(to*rate)),strength=(hz:number)=>{let c=0,s=0;for(let i=0;i<x.length;i++){const w=.5-.5*Math.cos(2*Math.PI*i/x.length);c+=x[i]*w*Math.cos(2*Math.PI*hz*i/rate);s+=x[i]*w*Math.sin(2*Math.PI*hz*i/rate);}return Math.hypot(c,s);};
  let best=0,top=-1;for(let midi=40;midi<=96;midi++){const v=strength(440*2**((midi-69)/12));if(v>top){top=v;best=midi;}}return best;
}
/** Where separate tones begin, in seconds: the sound rises out of a dip. */
export function tonesIn(sound:Stereo,rate:number,floor=.3){
  const x=mono(sound),hop=Math.round(.002*rate),level:number[]=[];for(let i=0;i+hop*4<=x.length;i+=hop)level.push(loudness(x,i,i+hop*4));
  // Against the moments that sound at all: a short tune in a long recording is mostly silence.
  const most=level.reduce((a,b)=>Math.max(a,b),0),heard=level.filter(v=>v>most*.05).sort((a,b)=>a-b),top=heard[Math.floor(heard.length*.8)]??0,out:number[]=[];let quiet=true;
  level.forEach((v,i)=>{if(v<top*floor*.6)quiet=true;else if(quiet&&v>top*floor){out.push(i*hop/rate);quiet=false;}});return out;
}
