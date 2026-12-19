import type {SongScore} from './types';
import type {ChordEditScope} from './chordSlice';
import {beatCoordinate, shiftByBeats} from './chordTiming';

export type InsertionStart = {beat:number; time:number; maxBeats:number};
const EPS=1e-6;

// Half-beat positions in a bar that no chord covers, each with the longest
// length (in half beats) that fits before the next chord or the bar line.
export function insertionStarts(score:SongScore,bar:ChordEditScope):InsertionStart[] {
  let barBeats:number,first:number;
  try {first=beatCoordinate(score,bar.start);barBeats=beatCoordinate(score,bar.end)-first;} catch {return [];}
  const options:InsertionStart[]=[];
  for(let k=0;k<=barBeats-.5+EPS;k+=.5){
    const time=shiftByBeats(score,bar.start,k);
    if(time>=bar.end-EPS)break;
    if(score.chords.some(c=>c.start<=time+EPS&&c.end>time+EPS))continue;
    const limit=Math.min(bar.end,...score.chords.filter(c=>c.start>time+EPS).map(c=>c.start));
    const maxBeats=Math.floor((beatCoordinate(score,limit)-first-k+EPS)*2)/2;
    if(maxBeats>=.5)options.push({beat:k+1,time,maxBeats});
  }
  return options;
}

export function insertChord(score:SongScore,start:number,end:number,symbol:string):SongScore {
  const name=symbol.trim();
  if(!name)throw new Error('請輸入和弦名稱。');
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end>score.song.duration_seconds+EPS||end-start<.1-EPS)throw new Error('新和弦超出歌曲範圍或太短。');
  if(score.chords.some(c=>c.start<end-EPS&&c.end>start+EPS))throw new Error('新和弦會和現有和弦重疊，請換位置或縮短長度。');
  const chord:SongScore['chords'][number]={id:'user-'+crypto.randomUUID(),start,end,symbol:name,source_symbol:null,shape_symbol:name,confidence:1,origin:'user',edited:true,voicing_id:null,available_voicings:[]};
  return {...score,chords:[...score.chords,chord].sort((a,b)=>a.start-b.start)};
}
