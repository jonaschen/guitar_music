import type {SongScore} from './types';
import {BAR_MARKS_VERSION,applyConstantGrid,meterName} from './constantBeatGrid';
import {beatsInBar,evenGrid} from './barShift';
import {carryChords} from './chordMoves';

type Beat=SongScore['beats'][number]&{/** Bar of the score this beat comes from. */from?:number};
/** One way to fill the time between two marks. */
export type SpanOption={beats:number;bars:number;/** Beats of a shorter bar right before the second mark; 0 when all are full. */rest:number;bpm:number};
export type Span={key:string;from:number;to:number;/** What was counted or chosen; null while the player has to choose. */chosen:SpanOption|null;/** Every count that is possible, for the player to choose from. */options:SpanOption[];
  /** Why it is not sure. */why:'between'|'far'|null};
export type BarMarkPlan={error:string}|{spans:Span[];/** Null until every span is settled. */score:SongScore|null;
  /** A first or last section whose bar is no longer in the song, and where it starts now. */ sections:{name:string;bar:number}[];/** Chords that found no room when they went along with their bars. */ dropped:string[]};

const EPS=1e-6;
/** A longer stretch lets a small tempo error add up to a whole bar. */
const FAR_BARS=32;
/** Change of tempo from one stretch to the next that is nothing unusual. */
const STEADY=.025;
/** A bar line this little before the recording starts is taken as its start (in beats). */
const AT_START=.25;
export const spanKey=(from:number,to:number)=>`${from}-${to}`;

/** The beats of the score, carried on evenly far past both ends, so that any mark has beats around it. */
function longBeats(score:SongScore,perBar:number):Beat[]{
  const beats=score.beats,n=beats.length,duration=score.song.duration_seconds,out:Beat[]=beats.map(b=>({...b,from:b.measure}));
  const pace=(list:typeof beats)=>{const gaps=list.slice(1).map((b,i)=>b.time-list[i].time).sort((a,b)=>a-b);return gaps[Math.floor(gaps.length/2)];};
  const first=pace(beats.slice(0,17)),last=pace(beats.slice(-17)),margin=duration*.3+8;
  for(let t=beats[0].time-first,next=out[0];t>-margin;t-=first){const beat=next.beat===1?perBar:next.beat-1;next={time:t,beat,measure:next.measure-(next.beat===1?1:0),confidence:1};out.unshift(next);}
  for(let t=beats[n-1].time+last,prev=out[out.length-1];t<duration+margin;t+=last){const beat=prev.beat>=perBar?1:prev.beat+1;prev={time:t,beat,measure:prev.measure+(beat===1?1:0),confidence:1};out.push(prev);}
  return out.map(b=>({...b,from:b.measure}));
}

/**
 * The bar lines laid out again from a few that were marked by hand. Marked lines are exact. The beats the score already has are
 * stretched to fit between them, so bars keep their numbers; before the first and after the last mark the nearest tempo goes on.
 * A stretch that does not hold a whole number of bars, or is very long, is left to the player (`choices`: beats by span).
 */
export function planBarMarks(score:SongScore,marked:number[],choices:Record<string,number>={},/** Chords keep their place in the bar instead of their time. */carry=false):BarMarkPlan{
  const perBar=beatsInBar(score),duration=score.song.duration_seconds,marks=[...marked].sort((a,b)=>a-b);
  if(score.analysis.timing_status==='unmetered'||score.beats.length<=perBar)return {error:'請先設定大概的速度，程式才算得出標線之間有幾小節。'};
  if(marks.length<2)return {error:'至少標 2 條小節線。'};
  const old=longBeats(score,perBar),downs=old.flatMap((b,i)=>b.beat===1?[i]:[]);
  const nearest=(x:number,after=-1)=>downs.filter(i=>i>after).reduce((a,b)=>Math.abs(b-x)<Math.abs(a-x)?b:a);
  const placeOf=(time:number)=>{let i=old.findIndex(b=>b.time>time)-1;i=Math.max(0,Math.min(old.length-2,i<0?old.length-2:i));return i+(time-old[i].time)/(old[i+1].time-old[i].time);};
  const spans:Span[]=[],pins=[nearest(placeOf(marks[0]))],ratios:number[]=[];let ratio=1;
  for(let i=1;i<marks.length;i++){
    const from=marks[i-1],to=marks[i],p=pins[i-1],x=placeOf(old[p].time+(to-from)/ratio),expected=x-p;
    if(expected<perBar*.5)return {error:`${from.toFixed(2)} 秒和 ${to.toFixed(2)} 秒的標線太近，不到半小節。`};
    const q=nearest(x,p),option=(beats:number):SpanOption=>({beats,bars:Math.floor(beats/perBar),rest:beats%perBar,bpm:60*beats/(to-from)});
    // Off by little, or by no more than a small change of tempo adds up to; an extra half bar stays well outside both.
    const off=Math.abs(x-q),close=off<=.15*perBar||off<=.3*perBar&&off<=STEADY*expected;
    const why=expected>FAR_BARS*perBar+.5?'far' as const:close?null:'between' as const;
    const low=Math.floor(expected/perBar)*perBar,counts=[...new Set([low,low+perBar,Math.round(expected),q-p])].filter(n=>n>0&&Math.abs(n-expected)<perBar).sort((a,b)=>a-b);
    const key=spanKey(from,to),options=counts.map(option),chosen=options.find(o=>o.beats===choices[key])??(why?null:option(q-p));
    spans.push({key,from,to,chosen,options,why});pins.push(q);
    // The tempo found here is the best guess for the next stretch.
    ratio=(to-from)/(chosen?.beats??expected)/((old[q].time-old[p].time)/(q-p));ratios.push(ratio);
  }
  if(spans.some(s=>!s.chosen))return {spans,score:null,sections:[],dropped:[]};

  const beats:Beat[]=[];
  const head=pins[0],tail=pins[pins.length-1],end=marks[marks.length-1];
  for(let k=0;k<head;k++){
    const time=marks[0]-(old[head].time-old[k].time)*ratios[0],step=(old[k+1].time-old[k].time)*ratios[0];
    if(time>-AT_START*step)beats.push({...old[k],time:Math.max(0,time)});
  }
  spans.forEach((s,i)=>{
    const p=pins[i],q=pins[i+1],count=s.chosen!.beats;
    if(count===q-p){const rate=(s.to-s.from)/(old[q].time-old[p].time);for(let k=p;k<q;k++)beats.push({...old[k],time:s.from+(old[k].time-old[p].time)*rate});return;}
    // Another number of beats than before: full bars, then what is left. Each takes the place of the next old bar.
    const bars=downs.filter(d=>d>=p&&d<q).map(d=>old[d].measure);
    for(let k=0;k<count;k++)beats.push({time:s.from+(s.to-s.from)*k/count,beat:k%perBar+1,measure:0,confidence:1,from:bars[Math.floor(k/perBar)]});
  });
  for(let k=tail;k<old.length;k++){const time=end+(old[k].time-old[tail].time)*ratios[ratios.length-1];if(time<duration-EPS)beats.push({...old[k],time});}

  // Bar 1 starts on the first downbeat; what belongs to a bar moves to the bar's new number.
  const numberOf=new Map<number,number>(),sizes=(list:Beat[],of:'measure'|'from')=>{const n=new Map<number,number>();for(const b of list)if(b[of]!==undefined)n.set(b[of]!,(n.get(b[of]!)??0)+1);return n;};
  let measure=0;const placed=beats.map(({from,...b})=>{if(b.beat===1)measure++;if(from!==undefined&&!numberOf.has(from))numberOf.set(from,measure);return {...b,time:+b.time.toFixed(6),measure};});
  const was=sizes(score.beats,'measure'),now=sizes(beats,'from'),lastBar=score.beats[score.beats.length-1].measure;
  for(const n of score.bar_notes??[])if(was.has(n.bar)){
    const what=n.notation.trim()?'簡譜':'歌詞';
    if(!numberOf.has(n.bar))return {error:`第 ${n.bar} 小節已填的${what}會沒有小節可放，所以沒有重排。請檢查標線，或改選別的小節數。`};
    if(n.notation.trim()&&n.bar!==lastBar&&now.get(n.bar)!<was.get(n.bar)!)return {error:`第 ${n.bar} 小節會變短，放不下已填的簡譜，所以沒有重排。`};
  }
  // A first or last section on a bar cut off by the edge of the song can lose that bar; it then takes the bar next to it, when that is free.
  const kept=[...numberOf.keys()],lowest=Math.min(...kept),highest=Math.max(...kept),relocated:{name:string;bar:number}[]=[];
  const sections=score.sections?.map(s=>{
    if(!was.has(s.from_bar)||numberOf.has(s.from_bar))return {...s,from_bar:numberOf.get(s.from_bar)??s.from_bar};
    const bar=s.from_bar>highest?measure:s.from_bar<lowest?Math.max(1,placed[0].measure):0;relocated.push({name:s.display_label,bar});return {...s,from_bar:bar};
  });
  for(const r of relocated){
    const other=sections!.find(s=>s.from_bar===r.bar&&s.display_label!==r.name)??(sections!.filter(s=>s.from_bar===r.bar).length>1?{display_label:r.name}:null);
    if(!r.bar||other)return {error:`段落「${r.name}」原本的小節不在新的排法裡${other?`，旁邊的小節已是「${other.display_label}」的開頭`:''}，所以沒有重排。標線已留著：請回和弦譜把「${r.name}」改到別的小節或刪除，再回來套用。`};
  }
  const unit=Number(score.analysis.time_signature.split('/')[1])||4,step=(placed[placed.length-1].time-placed[0].time)/(placed.length-1);
  let next:SongScore={...score,beats:placed,analysis:{...score.analysis,bpm:+(60/step*4/unit).toFixed(2),time_signature:score.analysis.time_signature||meterName(perBar)},
    ...(score.bar_notes?{bar_notes:score.bar_notes.map(n=>({...n,bar:numberOf.get(n.bar)??n.bar}))}:{}),...(sections?{sections}:{}),
    provenance:{...score.provenance,tempo_map_version:BAR_MARKS_VERSION,parameters:{...score.provenance.parameters,timing_origin:'user'}}};
  let dropped:string[]=[];
  if(carry){
    const oldTime=new Map(old.map(b=>[`${b.from}:${b.beat}`,b.time])),pairs=beats.flatMap((b):[number,number][]=>{const t=oldTime.get(`${b.from}:${b.beat}`);return t===undefined?[]:[[t,b.time]];});
    const r=carryChords(score,pairs);dropped=r.dropped;next={...next,chords:r.chords};
  }
  // One tempo throughout is an ordinary even grid, which every page can follow.
  const even=evenGrid(next,perBar);if(even)next=applyConstantGrid(next,even);
  next={...next,provenance:{...next.provenance,parameters:{...next.provenance.parameters,bar_marks:JSON.stringify(marks)}}};
  if(next.song_range){
    // A chosen start or end that was on a bar line stays on that bar line.
    const follow=(time:number)=>{const b=score.beats.find(b=>b.beat===1&&Math.abs(b.time-time)<2e-3),bar=b&&numberOf.get(b.measure);return bar===undefined?time:next.beats.find(x=>x.measure===bar&&x.beat===1)?.time??time;};
    const range={...next.song_range,start:follow(next.song_range.start),end:follow(next.song_range.end)};
    if(range.end>range.start)next={...next,song_range:range};
  }
  return {spans,score:next,sections:relocated,dropped};
}

/** The marks this score was laid out from, as long as they still are its bar lines. */
export function savedBarMarks(score:SongScore):number[]{
  try{
    const marks=JSON.parse(String(score.provenance.parameters?.bar_marks??'[]'));
    return Array.isArray(marks)&&marks.every(t=>typeof t==='number'&&score.beats.some(b=>b.beat===1&&Math.abs(b.time-t)<3e-3))?marks:[];
  }catch{return [];}
}

/** The strongest start of a low sound near a time; the time itself when nothing stands out. `level` is loudness per `step` seconds from `from` on. */
export function nearestOnset(level:number[],from:number,step:number,time:number,reach=.12):number{
  const rise=(i:number)=>(level[i+1]??0)-(level[i-1]??0),low=Math.max(1,Math.ceil((time-reach-from)/step)),high=Math.min(level.length-2,Math.floor((time+reach-from)/step));
  let best=-1;for(let i=low;i<=high;i++)if(best<0||rise(i)>rise(best))best=i;
  return best<0||rise(best)<.15?time:+(from+(best+.5)*step).toFixed(3);
}
