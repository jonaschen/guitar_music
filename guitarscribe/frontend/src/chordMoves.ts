import type {SongScore} from './types';

type Chord=SongScore['chords'][number];
/** Which chords move: all of them, those from one chord on, or only the place where one chord starts. */
export type MoveScope='all'|'from'|'one';
/** A chord shorter than this is a splinter, in seconds. */
const LEAST=.05,EDGE=.05,EPS=1e-6;

/** Time counted in beats of the score, whose tempo may change; carried on evenly past both ends. */
export function beatAxis(beats:SongScore['beats']){
  const last=beats.length-1,first=beats[1].time-beats[0].time,end=beats[last].time-beats[last-1].time;
  const time=(x:number)=>{if(x<0)return beats[0].time+x*first;if(x>=last)return beats[last].time+(x-last)*end;const i=Math.floor(x);return beats[i].time+(x-i)*(beats[i+1].time-beats[i].time);};
  const at=(t:number)=>{if(t<beats[0].time)return (t-beats[0].time)/first;if(t>=beats[last].time)return last+(t-beats[last].time)/end;const i=beats.findIndex(b=>b.time>t)-1;return i+(t-beats[i].time)/(beats[i+1].time-beats[i].time);};
  return {time,at};
}
const inOrder=(score:SongScore)=>[...score.chords].sort((a,b)=>a.start-b.start);
/** Chords cut to the recording; the names of those with no room left are told. */
function within(score:SongScore,chords:Chord[]):{score:SongScore;dropped:string[]}{
  const duration=score.song.duration_seconds,cut=chords.map(c=>({...c,start:+Math.max(0,c.start).toFixed(6),end:+Math.min(duration,c.end).toFixed(6)}));
  return {score:{...score,chords:cut.filter(c=>c.end-c.start>=LEAST)},dropped:cut.filter(c=>c.end-c.start<LEAST).map(c=>c.symbol)};
}

/** Chords moved by beats (later when positive) while every bar line stays. What meets the moved part grows or gives way. */
export function moveChords(score:SongScore,by:number,scope:MoveScope='all',id?:string):{score:SongScore;dropped:string[]}|{error:string}{
  if(score.beats.length<2)return {error:'請先設定拍格。'};
  const axis=beatAxis(score.beats),chords=inOrder(score),duration=score.song.duration_seconds,to=(t:number)=>axis.time(axis.at(t)+by);
  const i=scope==='all'?0:chords.findIndex(c=>c.id===id);if(i<0||!chords.length)return {error:'請先點選一個和弦。'};
  const ending=(c:Chord)=>by<0&&c.end>=duration-EDGE?c.end:to(c.end);
  if(scope==='all')return within(score,chords.map((c,k)=>({...c,start:!k&&by>0&&c.start<=EDGE?c.start:to(c.start),end:ending(c)})));
  const start=Math.max(0,to(chords[i].start)),before=chords[i-1];
  if(scope==='one'&&chords[i].end-start<LEAST||start>=duration-LEAST)return {error:`「${chords[i].symbol}」會不見，所以沒有移動。`};
  if(before&&start-before.start<LEAST)return {error:`前面的「${before.symbol}」會不見，所以沒有移動。請選更前面的和弦，或移整首。`};
  return within(score,chords.map((c,k)=>k===i-1?{...c,end:Math.abs(c.end-chords[i].start)<.02?start:Math.min(c.end,start)}
    :k<i||scope==='one'&&k>i?c:scope==='one'?{...c,start,edited:true}:{...c,start:to(c.start),end:ending(c)}));
}

/** Finest step of the offset, and how much a change of it costs, in beats. */
const FINE=.05,STIFF=1.5;
/**
 * All chords set onto the bar lines at once. They may be off alike, or more and more where two tempos differ: the offset is
 * followed along the song, changing only slowly, so that most changes fall on a bar line; then each goes to the nearest beat.
 */
export function placeOnBars(score:SongScore):{score:SongScore;moved:number;/** Least and most, in beats; positive is later. */least:number;most:number;byHand:number;dropped:string[]}|{error:string}{
  const downs=score.beats.flatMap((b,i)=>b.beat===1?[i]:[]),chords=inOrder(score),duration=score.song.duration_seconds;
  if(downs.length<3)return {error:'請先設定拍格。'};
  const perBar=Number(score.analysis.time_signature.split('/')[0])||4,axis=beatAxis(score.beats),last=downs.length-1;
  const edge=(t:number)=>t<=EDGE||t>=duration-EDGE;
  const points=[...new Set(chords.flatMap(c=>[c.start,c.end]).filter(t=>!edge(t)))].sort((a,b)=>a-b).map(t=>({t,x:axis.at(t)})),starts=points.filter(p=>chords.some(c=>c.start===p.t));
  if(!starts.length)return {error:'沒有可以移的和弦。'};
  // Place within the bar, also past the first and the last bar line.
  const cost=(x:number)=>{
    let k=downs.findIndex(d=>d>x)-1;if(k===-2)k=last;
    const from=k<0?downs[0]-perBar*Math.ceil((downs[0]-x)/perBar):k===last?downs[last]+perBar*Math.floor((x-downs[last])/perBar):downs[k],size=k>=0&&k<last?downs[k+1]-downs[k]:perBar,beat=x-from;
    const bar=Math.min(beat,size-beat),near=Math.abs(beat-Math.round(beat));return Math.min(1,2*bar,perBar%2?1:.35+2*Math.abs(beat-perBar/2),.7+2*near);
  };
  const half=Math.round(perBar*1.5/FINE),count=half*2+1,offset=(s:number)=>(s-half)*FINE,back:Int32Array[]=[];
  let sum=Float64Array.from({length:count},(_,s)=>cost(starts[0].x+offset(s))+.15*Math.abs(offset(s)));
  for(const p of starts.slice(1)){
    const from=Int32Array.from({length:count},(_,s)=>s),step=STIFF*FINE;
    for(let s=1;s<count;s++)if(sum[s-1]+step<sum[s]){sum[s]=sum[s-1]+step;from[s]=from[s-1];}
    for(let s=count-2;s>=0;s--)if(sum[s+1]+step<sum[s]){sum[s]=sum[s+1]+step;from[s]=from[s+1];}
    back.push(from);sum=sum.map((v,s)=>v+cost(p.x+offset(s))+.005*Math.abs(offset(s)));
  }
  let s=sum.reduce((a,v,i)=>v<sum[a]-1e-9||Math.abs(v-sum[a])<1e-9&&Math.abs(offset(i))<Math.abs(offset(a))?i:a,0);const path=[s];for(let i=back.length-1;i>=0;i--){s=back[i][s];path.unshift(s);}
  const to=new Map<number,number>();
  for(const p of points){const k=Math.max(0,starts.filter(q=>q.x<=p.x+EPS).length-1),x=p.x+offset(path[k]),near=Math.round(x);to.set(p.t,axis.time(Math.abs(x-near)<=.4?near:Math.round(x*2)/2));}
  const placed=chords.map(c=>({...c,start:to.get(c.start)??c.start,end:to.get(c.end)??c.end}));
  const r=within(score,placed.map((c,i)=>({...c,end:placed[i+1]?Math.min(c.end,Math.max(c.start,placed[i+1].start)):c.end})));
  const was=new Map(chords.map(c=>[c.id,c])),by=r.score.chords.filter(c=>!edge(was.get(c.id)!.start)).map(c=>({c,d:axis.at(c.start)-axis.at(was.get(c.id)!.start)})).filter(x=>Math.abs(x.d)>.01);
  return {...r,moved:by.length,least:Math.min(...by.map(x=>x.d)),most:Math.max(...by.map(x=>x.d)),byHand:by.filter(x=>x.c.origin==='user'||x.c.edited).length};
}

/** Chords kept at their place in the bar while the bar lines go elsewhere: `pairs` are old and new times of the same beats, in order. */
export function carryChords(score:SongScore,pairs:[number,number][]):{chords:Chord[];dropped:string[]}{
  const p=pairs.filter(([a],i)=>!i||a>pairs[i-1][0]+EPS);if(p.length<2)return {chords:score.chords,dropped:[]};
  const duration=score.song.duration_seconds,to=(t:number)=>{let i=p.findIndex(([a])=>a>t)-1;i=i===-2?p.length-2:Math.max(0,Math.min(p.length-2,i));return p[i][1]+(t-p[i][0])*(p[i+1][1]-p[i][1])/(p[i+1][0]-p[i][0]);};
  const r=within(score,inOrder(score).map(c=>({...c,start:c.start<=EDGE?c.start:to(c.start),end:c.end>=duration-EDGE?c.end:to(c.end)})));
  return {chords:r.score.chords,dropped:r.dropped};
}
