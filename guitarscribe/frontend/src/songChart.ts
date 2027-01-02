import type {SongScore} from './types';
import {validChordSymbol} from './chordPracticeDocument';
import {pitchOf,shiftedChordName} from './chordNames';

/** PBI-19: a chart found on the web, as written by the song-chart skill (skills/song-chart/references/chart-format.md). */
export type SongChart={title:string;key:string;shape:boolean;capo:number;bpm:number|null;meter:string;beats:number;estimated:boolean;
  sources:{title:string;url:string|null}[];sections:{label:string;bars:string[];repeat:number;unsure:string}[];notes:string[]};
type Part={symbol:string;/** Fractions of the bar. */from:number;to:number};
export type ChartBar={section:string;unsure:string;/** First bar of a section or of its repeat. */first:boolean;chords:Part[]};
const MAX_BARS=1000,EPS=1e-6,NONE='N.C.';
const text=(x:unknown,max=200)=>typeof x==='string'?x.trim().slice(0,max):'';
const list=(x:unknown):any[]=>Array.isArray(x)?x:[];
const whole=(x:unknown,min:number,max:number)=>Number.isInteger(x)&&(x as number)>=min&&(x as number)<=max;

/** Reads the chart out of a file or a whole pasted answer. Refuses rather than guesses. */
export function parseChart(raw:string):{chart:SongChart}|{error:string}{
  const fail=(why:string)=>({error:`這份譜讀不進來：${why}。可以把這句話貼回給 AI，請它修正。`});
  const from=raw.indexOf('{'),to=raw.lastIndexOf('}');let d:any;
  if(from<0||to<from||raw.length>500_000)return fail('裡面沒有譜的資料');
  try{d=JSON.parse(raw.slice(from,to+1));}catch{return fail('JSON 格式不完整');}
  if(d?.format!=='guitarscribe-chart'||d.version!==1)return fail('format 要是 "guitarscribe-chart"，version 要是 1');
  const meter=/^([1-9]|1[0-6])\/(2|4|8|16)$/.exec(String(d.time_signature??''));if(!meter)return fail('time_signature 要像 "4/4"');
  if(!['sounding','shape',undefined].includes(d.chords_are))return fail('chords_are 只能是 "sounding" 或 "shape"');
  const shape=d.chords_are==='shape';
  if(d.capo===undefined||d.capo===null?shape:!whole(d.capo,0,11))return fail('capo 要是 0–11，chords_are 是 "shape" 時一定要填');
  if(d.bpm!==undefined&&d.bpm!==null&&!(typeof d.bpm==='number'&&d.bpm>=20&&d.bpm<=400))return fail('bpm 要是 20–400 的數字');
  const sources=list(d.sources).map(s=>({title:text(s?.title)||text(s?.url),url:/^https?:\/\//i.test(text(s?.url,2000))?text(s.url,2000):null})).filter(s=>s.title);
  if(!sources.length||sources.length!==list(d.sources).length)return fail('sources 至少要有一個來源');
  if(!list(d.sections).length)return fail('sections 至少要有一段');
  const beats=Number(meter[1]);let total=0,sounding=false;
  for(const s of d.sections){
    if(typeof s?.label!=='string'||!list(s.bars).length)return fail('每一段都要有 label 和 bars');
    if(s.repeat!==undefined&&!whole(s.repeat,1,32))return fail(`「${text(s.label)}」的 repeat 要是 1–32`);
    if((total+=s.bars.length*(s.repeat??1))>MAX_BARS)return fail(`超過 ${MAX_BARS} 小節`);
    for(const [i,bar] of s.bars.entries()){
      const where=`「${text(s.label)}」第 ${i+1} 小節`,tokens=typeof bar==='string'?bar.split(/\s+/).filter(Boolean):[];
      if(!tokens.length)return fail(where+'是空的');
      if(tokens.length===1&&tokens[0]==='%'){if(!sounding)return fail(where+'前面沒有可以重複的小節');continue;}
      if(beats%tokens.length&&tokens.length!==2*beats)return fail(`${where}有 ${tokens.length} 格，分不進 ${beats} 拍`);
      const bad=tokens.filter((t:string)=>t!=='.'&&!validChordSymbol(t));if(bad.length)return fail(`${where}看不懂 ${bad.join(' ').slice(0,60)}`);
      if(tokens[0]==='.'&&!sounding)return fail(where+'前面沒有可以延續的和弦');
      sounding=true;
    }
  }
  return {chart:{title:text(d.title),key:text(d.key,20),shape,capo:d.capo??0,bpm:d.bpm??null,meter:meter[0],beats,estimated:d.bar_lines==='estimated',sources,
    sections:d.sections.map((s:any)=>({label:text(s.label,60),bars:s.bars,repeat:s.repeat??1,unsure:text(s.unsure)})),notes:list(d.notes).map(n=>text(n,500)).filter(Boolean).slice(0,20)}};
}

/** Every bar in playing order. */
export function chartBars(chart:SongChart):ChartBar[]{
  const out:ChartBar[]=[];let last=NONE;
  for(const s of chart.sections)for(let r=0;r<s.repeat;r++)s.bars.forEach((bar,i)=>{
    const tokens=bar.split(/\s+/).filter(Boolean);let chords:Part[]=[];
    if(tokens[0]==='%')chords=out[out.length-1].chords;
    else tokens.forEach((t,k)=>{const to=(k+1)/tokens.length;if(t==='.'&&chords.length)chords[chords.length-1].to=to;else chords.push({symbol:t==='.'?last:t,from:k/tokens.length,to});});
    last=chords[chords.length-1].symbol;out.push({section:s.label,unsure:s.unsure,first:i===0,chords});
  });
  return out;
}

type Sound={root:number;bass:number;family:string;quality:string}|null;
const sounds=new Map<string,Sound>();
function soundOf(symbol:string):Sound{
  if(symbol===NONE)return null;
  let s=sounds.get(symbol);if(s!==undefined)return s;
  const m=/^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/.exec(symbol);
  if(!m)s=null;else{
    const quality=m[2].replace(/^(maj|M)(?=$)/,'').replace(/^M(?=\d)/,'maj').replace(/^min/,'m').replace(/^ø7?$/,'m7b5').replace(/^°(7?)$/,'dim$1');
    s={root:pitchOf(m[1]),bass:pitchOf(m[3]??m[1]),quality,family:/^m(?!aj)/.test(quality)?'m':/^dim/.test(quality)?'dim':/^sus/.test(quality)?'sus':'M'};
  }
  sounds.set(symbol,s);return s;
}
const equal=(a:string,b:string)=>{const x=soundOf(a),y=soundOf(b);return x===y||!!x&&!!y&&x.root===y.root&&x.bass===y.bass&&x.quality===y.quality;};
/** How alike two chords are, from 0 to 1; the chart's one is moved up by `shift`. */
function alike(song:Sound,chart:Sound,shift:number):number{
  if(!song||!chart)return !song&&!chart?1:0;
  const root=(chart.root+shift)%12;
  if(song.root===root)return song.family===chart.family?1:.6;
  // Relative major and minor share two of three notes and are often taken for each other.
  const step=(root-song.root+12)%12;
  return song.family==='M'&&chart.family==='m'&&(step===9||step===4)||song.family==='m'&&chart.family==='M'&&(step===3||step===8)?.35:0;
}

type SongBar={bar:number;start:number;end:number;times:number[]};
function songBars(score:SongScore,perBar:number):SongBar[]{
  const b=score.beats,step=(b[b.length-1].time-b[0].time)/(b.length-1),out:SongBar[]=[];
  b.forEach((x,i)=>{if(x.beat===1){const times=b.slice(i,i+perBar).map(y=>y.time),end=b[i+perBar]?.time??times[times.length-1]+step;
    if(times.length===perBar&&b[i+perBar-1].measure===x.measure&&end<=score.song.duration_seconds+.05)out.push({bar:x.measure,start:x.time,end:Math.min(end,score.song.duration_seconds),times:[...times,Math.min(end,score.song.duration_seconds)]});}});
  return out;
}
/** Time at a fraction of a bar, following its own beats. */
const timeAt=(bar:SongBar,fraction:number)=>{const x=fraction*(bar.times.length-1),i=Math.min(Math.floor(x+EPS),bar.times.length-2);return bar.times[i]+(x-i)*(bar.times[i+1]-bar.times[i]);};

// Bars follow one another; anything else costs, and a jump to the start of a section costs least: recordings repeat or skip whole sections.
const TO_SECTION=.8,TO_BAR=2.5,HOLD=1.6,OFF_CHART=.35,LEAVE=.9;
/** For each bar of the song the chart bar played there, or -1 where the chart has nothing (a solo, an intro). */
function follow(like:number[][],first:boolean[],/** Bars at the start that must go through the chart from its first bar on. */held=0):{path:number[];score:number}{
  const n=first.length,back:Int32Array[]=[];let on=new Float64Array(n),off=0;
  like.forEach((row,t)=>{
    const from=new Int32Array(n+1),next=new Float64Array(n);
    if(t<held){next.fill(-Infinity);next[t]=(t?on[t-1]:0)+row[t];from[t]=t-1;from[n]=-1;on=next;off=-Infinity;back.push(from);return;}
    let best=0;for(let j=1;j<n;j++)if(on[j]>on[best])best=j;
    for(let j=0;j<n;j++){
      let value=t?off-(first[j]?0:TO_BAR):first[j]?0:-TO_BAR,way=-1;
      if(t){const take=(v:number,w:number)=>{if(v>value+1e-9){value=v;way=w;}};
        if(j)take(on[j-1],j-1);take(on[best]-(first[j]?TO_SECTION:TO_BAR),best);take(on[j]-HOLD,j);}
      next[j]=value+row[j];from[j]=way;
    }
    let stay=off,way=-1;if(t&&on[best]-LEAVE>stay){stay=on[best]-LEAVE;way=best;}
    from[n]=way;off=stay+OFF_CHART;on=next;back.push(from);
  });
  let at=-1,score=off;for(let j=0;j<n;j++)if(on[j]>score){score=on[j];at=j;}
  const path=new Array<number>(like.length);
  for(let t=like.length-1;t>=0;t--){path[t]=at;at=back[t][at<0?n:at];}
  return {path,score};
}

export type ComparedBar={bar:number;start:number;end:number;section:string;unsure:string;/** Names shown; chords are those of the chart. */now:string;chart:string;chords:{symbol:string;start:number;end:number}[];
  same:boolean;/** The same names, but a change is not where the bar lines put it. */off:boolean;manual:boolean;/** The analysis had this chord among its own candidates. */heard:boolean;/** Chosen for the player at first. */picked:boolean};
export type Comparison={bars:ComparedBar[];/** Bars of the song the chart says nothing about. */unmatched:number[];/** Semitones the chart was moved up. */shift:number;fits:boolean;/** The first bar of the song that is on the chart, and its place there, counted within the section. */begins:{bar:number;section:string;line:number}|null;/** Twice or half the tempo. */tempo:string};

/** `start`: the bar of the song where the chart begins, when the player says so; `empty`: there are no chords before it. */
export function compareChart(score:SongScore,chart:SongChart,{start,empty=false}:{start?:number;empty?:boolean}={}):Comparison|{error:string}{
  const perBar=Number(score.analysis.time_signature.split('/')[0]);
  if(score.analysis.timing_status==='unmetered'||score.beats.length<=perBar)return {error:'請先設定拍格，才知道每個小節在哪裡。'};
  if(score.analysis.time_signature!==chart.meter)return {error:`譜是 ${chart.meter}，這首歌的拍格是 ${score.analysis.time_signature}。請先確認哪個對，再對照。`};
  const song=songBars(score,perBar),lines=chartBars(chart),base=chart.shape?chart.capo:0;if(!song.length)return {error:'這首歌沒有完整的小節可以對照。'};
  const chordAt=(time:number)=>score.chords.find(c=>c.start<=time+EPS&&c.end>time+EPS)?.symbol??NONE;
  const slots=perBar*2,middles=Array.from({length:slots},(_,i)=>(i+.5)/slots);
  const played=song.map(b=>middles.map(m=>chordAt(timeAt(b,m)))),written=lines.map(l=>middles.map(m=>l.chords.find(c=>c.to>m)!.symbol));
  // A bar is compared once for each pair of different contents.
  const kinds=new Map<string,number>(),kindOf=written.map(w=>{const k=w.join(' ');if(!kinds.has(k))kinds.set(k,kinds.size);return kinds.get(k)!;}),contents=[...kinds.keys()].map(k=>k.split(' ').map(soundOf));
  const heardSounds=played.map(p=>p.map(soundOf)),first=lines.map(l=>l.first);
  // Put in place by hand, the whole first section stays there; later ones may still be repeated or left out.
  const at=Math.max(0,song.findIndex(b=>b.bar===start)),other=lines.findIndex(l=>l.section!==lines[0].section),held=start!==undefined&&song.some(b=>b.bar===start)?Math.min(other<0?lines.length:other,song.length-at):0;
  let best:{path:number[];score:number;shift:number;like:number[][]}|null=null;
  for(let i=0;i<12;i++){
    const shift=(base+i)%12,byKind=heardSounds.map(p=>contents.map(c=>c.reduce((sum,x,k)=>sum+alike(p[k],x,shift),0)/slots)),like=byKind.map(row=>kindOf.map(k=>row[k])),found=follow(like,first);
    // The key the chart gives stays unless another one is clearly better.
    if(!best||found.score>best.score+(best.shift===base?.02*song.length:1e-9))best={...found,shift,like};
  }
  // The key is that of the free fit: a chart put a bar off must not be moved to another key to suit.
  if(held){const tail=follow(best!.like.slice(at),first,held);best={...best!,score:tail.score,path:[...new Array<number>(at).fill(-1),...tail.path]};}
  const {path,shift,like}=best!,mapped=path.filter(j=>j>=0),AGREE=.9;
  // The whole path, its jumps and uncovered bars paid for. Likeness of the matched bars alone lets a chart of any song in the same key
  // through; measured on 400 made-up songs, 98% of wrong charts stay under .53 and 98% of right ones, badly heard, are over .57.
  const fits=mapped.length>=Math.min(4,song.length)&&best!.score/(song.length-at)>=.55;
  const target=score.key_context.target,flats=['F','Bb','Eb','Ab','Db','Gb'].includes(target.mode==='minor'?shiftedChordName(target.key,3,true):target.key);
  const bars=song.flatMap((b,t):ComparedBar[]=>{
    const j=path[t];
    if(j<0&&empty&&held&&t<at){
      const here=score.chords.filter(c=>c.end>b.start+EPS&&c.start<b.end-EPS),same=!here.length;
      return [{bar:b.bar,start:b.start,end:b.end,section:'空白開頭',unsure:'',now:here.map(c=>c.symbol).join(' ')||NONE,chart:NONE,chords:[{symbol:NONE,start:b.start,end:b.end}],same,off:false,manual:here.some(c=>c.origin==='user'||c.edited),heard:false,picked:!same}];
    }
    if(j<0)return [];
    const line=lines[j],chords=line.chords.map(c=>({symbol:c.symbol===NONE?NONE:shiftedChordName(c.symbol,shift,flats),start:timeAt(b,c.from),end:timeAt(b,c.to)}));
    const here=score.chords.filter(c=>c.end>b.start+EPS&&c.start<b.end-EPS),same=middles.every((m,i)=>equal(played[t][i],chords.find((_,k)=>line.chords[k].to>m)!.symbol));
    const names=played[t].filter((s,i)=>!i||s!==played[t][i-1]),manual=here.some(c=>c.origin==='user'||c.edited);
    // Time in the bar at which something else sounds than the chart says, though the names agree.
    const cuts=[b.start,b.end,...here.flatMap(c=>[c.start,c.end]),...chords.map(c=>c.start)].filter(x=>x>=b.start&&x<=b.end).sort((x,y)=>x-y);
    const wrong=same?cuts.slice(1).reduce((sum,x,k)=>{const m=(x+cuts[k])/2;return sum+(x-cuts[k]>EPS&&!equal(chordAt(m),chords.find(c=>c.end>m)?.symbol??NONE)?x-cuts[k]:0);},0):0;
    const off=wrong>.08*(b.end-b.start)/perBar;
    // The bars around it must agree, so that a chart gone astray is not taken over.
    const around=[-2,-1,1,2].filter(d=>path[t+d]!==undefined&&path[t+d]===j+d).map(d=>like[t+d][j+d]),sure=around.length>=2&&around.filter(x=>x>=AGREE).length>=around.length/2;
    const changed=chords.filter((c,k)=>middles.some((m,i)=>m>=line.chords[k].from&&m<line.chords[k].to&&!equal(played[t][i],c.symbol)));
    const heard=changed.length>0&&changed.every(c=>here.some(h=>h.start<c.end&&h.end>c.start&&h.label_candidates?.some(x=>equal(x.label,c.symbol))));
    return [{bar:b.bar,start:b.start,end:b.end,section:line.section,unsure:line.unsure,now:names.join(' '),chart:chords.map(c=>c.symbol).join(' '),chords,same,off,manual,heard,picked:fits&&!same&&!manual&&sure}];
  });
  const ratio=chart.bpm?score.analysis.bpm/chart.bpm:1,twice=[2,.5].find(x=>Math.abs(ratio/x-1)<.12);
  const t0=path.findIndex(j=>j>=0);let top=path[t0]??0;while(top>0&&!lines[top].first)top--;
  const begins=t0<0?null:{bar:song[t0].bar,section:lines[path[t0]].section,line:path[t0]-top+1},shown=new Set(bars.map(b=>b.bar));
  return {bars,begins,unmatched:song.filter(b=>!shown.has(b.bar)).map(b=>b.bar),shift:(shift-base+12)%12,fits,tempo:twice?`譜的速度是 ${chart.bpm}，這首歌的拍格是 ${Math.round(score.analysis.bpm)}，差一倍；小節會對不起來，請先確認拍格。`:''};
}

/** The score with the chart's chords in the chosen bars; every other chord keeps its name and time. */
export function applyChart(score:SongScore,comparison:Comparison,chosen:number[]):SongScore{
  const bars=comparison.bars.filter(b=>chosen.includes(b.bar));if(!bars.length)return score;
  let chords=score.chords;
  for(const b of bars){
    chords=chords.flatMap(c=>c.end<=b.start+EPS||c.start>=b.end-EPS?[c]:[...(c.start<b.start-EPS?[{...c,end:b.start}]:[]),...(c.end>b.end+EPS?[{...c,id:crypto.randomUUID(),start:b.end}]:[])]);
    for(const c of b.chords)if(c.symbol!==NONE){
      const id="user-"+crypto.randomUUID();
      chords=[...chords,{id,start:c.start,end:c.end,symbol:c.symbol,source_symbol:shiftedChordName(c.symbol,-score.key_context.transpose_semitones),shape_symbol:shiftedChordName(c.symbol,-score.guitar.capo),
        confidence:1,origin:'user',edited:true,voicing_id:null,available_voicings:[]}];
    }
  }
  // What a cut leaves of a neighbour, when shorter than half a beat, is taken over by the chord beside it.
  chords=[...chords].sort((a,b)=>a.start-b.start);
  const half=(bars[0].end-bars[0].start)/Number(score.analysis.time_signature.split('/')[0])/2,length=new Map(score.chords.map(c=>[c.id,c.end-c.start]));
  for(let i=chords.length-1;i>=0;i--){
    const c=chords[i],left=c.end-c.start,prev=chords[i-1],next=chords[i+1];
    const cutEnd=bars.some(b=>Math.abs(c.end-b.start)<EPS),cutStart=bars.some(b=>Math.abs(c.start-b.end)<EPS);
    if(left>=half||!(cutEnd||cutStart)||Math.abs((length.get(c.id)??Infinity)-left)<EPS)continue;
    if(cutEnd&&prev&&Math.abs(prev.end-c.start)<.02)chords[i-1]={...prev,end:c.end};else if(cutStart&&next&&Math.abs(next.start-c.end)<.02)chords[i+1]={...next,start:c.start};
    chords=chords.filter((_,k)=>k!==i);
  }
  return {...score,chords};
}
