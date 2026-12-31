import type {SongScore} from './types';
import {MANUAL_GRID_VERSION,applyConstantGrid,firstDownbeat,gridFromScore,type ConstantGrid} from './constantBeatGrid';

type Beats=SongScore['beats'];
const mod=(n:number,m:number)=>((n%m)+m)%m;
/** Farthest a beat may sit from an even grid that takes its place. */
const EVEN=.002;

export const beatsInBar=(score:SongScore)=>Number(score.analysis.time_signature.split('/')[0])||Math.max(...score.beats.map(b=>b.beat));

/** The even grid the beats lie on; null when they are uneven, so that a hand-corrected or drifting grid is never flattened. */
function evenGrid(score:SongScore,perBar:number):ConstantGrid|null{
  if(score.provenance.tempo_map_version===MANUAL_GRID_VERSION)return gridFromScore(score);
  const beats=score.beats,step=(beats.at(-1)!.time-beats[0].time)/(beats.length-1),down=beats.findIndex(b=>b.beat===1);
  if(down<0||beats.some((b,i)=>Math.abs(beats[0].time+i*step-b.time)>EVEN))return null;
  return {bpm:60/step,beatsPerBar:perBar,anchor:beats[0].time+down*step};
}

/**
 * The chords moved over the bars by whole beats (to the right when positive). Only which beat is beat 1 changes: chords keep
 * their time in the recording. Lyrics and jianpu belong to a bar, so they go along with it, also when bar 1 becomes another bar.
 */
export function moveChordsOverBars(score:SongScore,right:number):{score:SongScore}|{error:string}{
  const old=score.beats,perBar=beatsInBar(score),lines=-right;
  if(score.analysis.timing_status==='unmetered'||old.length<=perBar)return {error:'請先設定拍格，再左右移拍。'};
  if(old.some((b,i)=>b.beat!==mod(old[0].beat-1+i,perBar)+1))return {error:'這首歌有拍數不一樣的小節，不能整首左右移拍。'};
  const even=evenGrid(score,perBar);let next:SongScore;
  if(even){
    // Kept finer than the page shows, so moving there and back leaves the beats where they were.
    const anchor=firstDownbeat({...even,anchor:firstDownbeat(even)+lines*60/even.bpm});
    next=applyConstantGrid(score,{...even,anchor:Math.max(0,+anchor.toFixed(9))});
  }else{
    let measure=0;
    next={...score,beats:old.map(b=>{const beat=mod(b.beat-1-lines,perBar)+1;if(beat===1)measure++;return {...b,beat,measure};}),
      provenance:{...score.provenance,parameters:{...score.provenance.parameters,timing_origin:'user'}}};
  }
  const nearest=(beats:Beats,time:number)=>beats.reduce((a,b)=>Math.abs(b.time-time)<Math.abs(a.time-time)?b:a);
  const from=old.findIndex((b,i)=>b.beat===1&&!!old[i+lines]),renumber=nearest(next.beats,old[from+lines].time).measure-old[from].measure;
  const has=(beats:Beats,bar:number)=>beats.some(b=>b.measure===bar),notes=score.bar_notes?.map(n=>({...n,bar:n.bar+renumber}));
  if(notes?.some((n,i)=>has(old,score.bar_notes![i].bar)&&!has(next.beats,n.bar)))return {error:'弱起或最後一小節的歌詞、簡譜會落到歌曲外，所以沒有移動。'};
  if(notes)next={...next,bar_notes:notes};
  const range=score.song_range;
  if(range&&range.start>1e-6)next={...next,song_range:{...range,start:next.beats.filter(b=>b.beat===1&&b.time<=range.start+1e-6).at(-1)?.time??0}};
  return {score:next};
}
