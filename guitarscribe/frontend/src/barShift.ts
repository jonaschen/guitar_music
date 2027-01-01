import type {SongScore} from './types';
import {MANUAL_GRID_VERSION,MOVED_BARS_VERSION,applyConstantGrid,firstDownbeat,gridFromScore,isHandGrid,type ConstantGrid} from './constantBeatGrid';

type Beats=SongScore['beats'];
const mod=(n:number,m:number)=>((n%m)+m)%m;
/** Farthest a beat may sit from an even grid that takes its place. */
const EVEN=.002;

export const beatsInBar=(score:SongScore)=>Number(score.analysis.time_signature.split('/')[0])||Math.max(...score.beats.map(b=>b.beat));
const regular=(beats:Beats,perBar:number)=>beats.every((b,i)=>b.beat===mod(beats[0].beat-1+i,perBar)+1);

/** Bars inside the song with fewer beats than the others; a pickup and a cut-off last bar do not count. */
export function shortBars(score:SongScore):{bar:number;beats:number}[]{
  const perBar=beatsInBar(score),starts=score.beats.flatMap((b,i)=>b.beat===1?[i]:[]);
  return starts.flatMap((from,i)=>i+1<starts.length&&starts[i+1]-from<perBar?[{bar:score.beats[from].measure,beats:starts[i+1]-from}]:[]);
}

/** Beat numbers moved over the beats; what comes in at either end counts on evenly. */
export function beatNumberAt(beats:Beats,i:number,perBar:number){
  const last=beats.length-1;
  return i<0?mod(beats[0].beat-1+i,perBar)+1:i>last?mod(beats[last].beat-1+i-last,perBar)+1:beats[i].beat;
}

/** The even grid the beats lie on; null when they are uneven, so that a hand-corrected or drifting grid is never flattened. */
export function evenGrid(score:SongScore,perBar:number):ConstantGrid|null{
  if(!regular(score.beats,perBar))return null;
  if(score.provenance.tempo_map_version===MANUAL_GRID_VERSION)return gridFromScore(score);
  const beats=score.beats,step=(beats.at(-1)!.time-beats[0].time)/(beats.length-1),down=beats.findIndex(b=>b.beat===1);
  if(down<0||beats.some((b,i)=>Math.abs(beats[0].time+i*step-b.time)>EVEN))return null;
  return {bpm:60/step,beatsPerBar:perBar,anchor:beats[0].time+down*step};
}

/** New beat numbers on the same beat times, with a hand-set tempo kept exact. */
function renumbered(score:SongScore,beats:Beats,perBar:number):SongScore{
  const version=score.provenance.tempo_map_version,parameters={...score.provenance.parameters,timing_origin:'user'};
  if(!isHandGrid(version))return {...score,beats,provenance:{...score.provenance,parameters}};
  const first=beats.find(b=>b.beat===1)!.time,grid=gridFromScore(score)!,anchor=Math.abs(first-firstDownbeat(grid))<1e-5?grid.anchor:first;
  // Every bar full again: an ordinary even grid, as before the first move.
  if(regular(beats,perBar))return applyConstantGrid(score,{...grid,anchor});
  return {...score,beats,provenance:{...score.provenance,tempo_map_version:MOVED_BARS_VERSION,parameters:{...parameters,manual_grid_anchor:anchor}}};
}

/** A song start stays on a bar line. */
function withStartOnBar(score:SongScore,from=0):SongScore{
  const range=score.song_range;
  return range&&range.start>1e-6&&range.start>=from-1e-6?{...score,song_range:{...range,start:score.beats.filter(b=>b.beat===1&&b.time<=range.start+1e-6).at(-1)?.time??0}}:score;
}

/**
 * The chords moved over the bars by whole beats (to the right when positive). Only which beat is beat 1 changes: chords keep
 * their time in the recording. Lyrics and jianpu belong to a bar, so they go along with it, also when bar 1 becomes another bar.
 */
export function moveChordsOverBars(score:SongScore,right:number):{score:SongScore}|{error:string}{
  const old=score.beats,perBar=beatsInBar(score),lines=-right;
  if(score.analysis.timing_status==='unmetered'||old.length<=perBar)return {error:'請先設定拍格，再左右移拍。'};
  const even=evenGrid(score,perBar);let next:SongScore;
  if(even){
    // Kept finer than the page shows, so moving there and back leaves the beats where they were.
    const anchor=firstDownbeat({...even,anchor:firstDownbeat(even)+lines*60/even.bpm});
    next=applyConstantGrid(score,{...even,anchor:Math.max(0,+anchor.toFixed(9))});
  }else{
    let measure=0;
    next=renumbered(score,old.map((b,i)=>{const beat=beatNumberAt(old,i-lines,perBar);if(beat===1)measure++;return {...b,beat,measure};}),perBar);
  }
  const nearest=(beats:Beats,time:number)=>beats.reduce((a,b)=>Math.abs(b.time-time)<Math.abs(a.time-time)?b:a);
  const from=old.findIndex((b,i)=>b.beat===1&&!!old[i+lines]),renumber=nearest(next.beats,old[from+lines].time).measure-old[from].measure;
  const has=(beats:Beats,bar:number)=>beats.some(b=>b.measure===bar),notes=score.bar_notes?.map(n=>({...n,bar:n.bar+renumber}));
  if(notes?.some((n,i)=>has(old,score.bar_notes![i].bar)&&!has(next.beats,n.bar)))return {error:'弱起或最後一小節的歌詞、簡譜會落到歌曲外，所以沒有移動。'};
  if(notes)next={...next,bar_notes:notes};
  return {score:withStartOnBar(next)};
}

/**
 * PBI-18b: the same from one bar to the end of the song; what comes before keeps its bar lines. The beats left over or missing
 * where the two meet make one shorter bar, as in a song with an extra half bar. Null `short` when every bar there is full.
 */
export function moveChordsFromBar(score:SongScore,bar:number,right:number):{score:SongScore;/** The first moved bar's number now. */bar:number;short:{bar:number;beats:number}|null;/** A last section left without a bar of its own, and where it starts now. */section:{name:string;bar:number}|null}|{error:string}{
  const old=score.beats,perBar=beatsInBar(score),lines=-right;
  if(score.analysis.timing_status==='unmetered'||old.length<=perBar)return {error:'請先設定拍格，再左右移拍。'};
  const at=old.findIndex(b=>b.measure===bar&&b.beat===1);if(at<0)return {error:`找不到第 ${bar} 小節。`};
  let before=at-1;while(before>=0&&old[before].beat!==1)before--;
  if(before<0)return {error:'前面沒有完整的小節，請改用「整首」。'};
  const to=at+lines,length=to-before,prior=old[before].measure,full=Math.floor(length/perBar),rest=length%perBar;
  if(length<0||to>=old.length)return {error:length<0?`第 ${prior} 小節沒有這麼多拍，所以沒有移動。`:'後面沒有這麼多拍可以移，所以沒有移動。'};
  const moved=prior+full+(rest?1:0),by=moved-bar;let measure=moved-1;
  const beats=old.map((b,i)=>{
    if(i<before)return b;
    if(i<to)return {...b,beat:(i-before)%perBar+1,measure:prior+Math.floor((i-before)/perBar)};
    const beat=beatNumberAt(old,i-lines,perBar);if(beat===1)measure++;
    return {...b,beat,measure};
  });
  const notes=score.bar_notes?.map(n=>n.bar>=bar?{...n,bar:n.bar+by}:n),held=score.bar_notes?.find(n=>n.bar===prior);
  if(held&&(!length||held.notation.trim()&&length<at-before))return {error:`第 ${prior} 小節會變短，放不下已填的${length?'簡譜':'歌詞或簡譜'}，所以沒有移動。請先改短，或從別的小節開始移。`};
  const end=beats.at(-1)!.measure;
  if(notes?.some((n,i)=>n.bar>end&&score.bar_notes![i].bar<=old.at(-1)!.measure))return {error:'最後一小節的歌詞、簡譜會落到歌曲外，所以沒有移動。'};
  let sections=score.sections?.map(s=>s.from_bar>=bar?{...s,from_bar:s.from_bar+by}:s),section:{name:string;bar:number}|null=null;
  // A last section on a few beats at the very end can lose its bar; it then takes the last bar there is, when that is free.
  const over=sections?.filter((s,i)=>s.from_bar>end&&score.sections![i].from_bar<=old.at(-1)!.measure)??[];
  if(over.length===1&&!sections!.some(s=>s.from_bar===end)){section={name:over[0].display_label,bar:end};sections=sections!.map(s=>s===over[0]?{...s,from_bar:end}:s);}
  if(sections&&(new Set(sections.map(s=>s.from_bar)).size<sections.length||sections.some((s,i)=>s.from_bar>end&&score.sections![i].from_bar<=old.at(-1)!.measure)))return {error:'有一個段落會沒有小節可放，所以沒有移動。'};
  const next=withStartOnBar({...renumbered(score,beats,perBar),...(notes?{bar_notes:notes}:{}),...(sections?{sections}:{})},old[before].time);
  return {score:next,bar:moved,short:rest?{bar:moved-1,beats:rest}:null,section};
}
