import type {SongScore} from './types';

/** One whole-song tempo: beat length, beats per bar and the phase of a downbeat (seconds). */
export type ConstantGrid={bpm:number;beatsPerBar:number;anchor:number};
export const MANUAL_GRID_VERSION='manual-constant-grid-v1';
/** The same even beats, with one or more shorter bars where the bar lines were moved from a bar on (PBI-18b). */
export const MOVED_BARS_VERSION='manual-moved-bars-v1';
/** Bar lines laid out from a few marked by hand; the tempo may change along the song (PBI-07i). */
export const BAR_MARKS_VERSION='manual-bar-marks-v1';
/** Tempo and first bar line were set by the user and are saved exactly. */
export const isHandGrid=(version?:string)=>version===MANUAL_GRID_VERSION||version===MOVED_BARS_VERSION;
const EPS=1e-6;

export const beatSeconds=(grid:ConstantGrid)=>60/grid.bpm;
/** Six beats in a bar are eighth notes felt in two groups of three: 6/8. */
const beatUnit=(beatsPerBar:number)=>beatsPerBar===6?8:4;
export const meterName=(beatsPerBar:number)=>`${beatsPerBar}/${beatUnit(beatsPerBar)}`;
/** Tempo as printed on a score; in 6/8 also the slower pulse a player taps. */
export const tempoName=(bpm:number,beatsPerBar:number)=>beatUnit(beatsPerBar)===8?`♪=${+bpm.toFixed(2)}（♩.=${+(bpm/3).toFixed(2)}）`:`♩=${+bpm.toFixed(2)}`;
/** Seconds per beat of a saved score: its bpm counts quarter notes, while one beat may be an eighth. */
export const scoreBeatSeconds=(score:SongScore)=>60/Math.max(score.analysis.bpm,1)*4/(Number(score.analysis.time_signature.split('/')[1])||4);
const mod=(n:number,m:number)=>((n%m)+m)%m;

/** Earliest downbeat at or after 0: bar 1 starts here, earlier beats are a pickup (measure 0). */
export function firstDownbeat(grid:ConstantGrid){
  const bar=beatSeconds(grid)*grid.beatsPerBar;
  return grid.anchor-bar*Math.floor((grid.anchor+EPS)/bar);
}

export function buildGridBeats(grid:ConstantGrid,duration:number):SongScore['beats']{
  const beat=beatSeconds(grid),first=firstDownbeat(grid),beats:SongScore['beats']=[];
  for(let k=Math.ceil(-first/beat-EPS);first+k*beat<duration-EPS;k++){
    const time=Math.max(0,+(first+k*beat).toFixed(6));
    beats.push({time,beat:mod(k,grid.beatsPerBar)+1,measure:Math.floor(k/grid.beatsPerBar)+1,confidence:1});
  }
  return beats;
}

/** Read the grid a metered score already uses; null when the song has no usable beat grid. */
export function gridFromScore(score:SongScore):ConstantGrid|null{
  const beats=score.beats;
  if(score.analysis.timing_status==='unmetered'||beats.length<2)return null;
  // A grid the user set is read back exactly, not re-estimated from rounded beat times.
  const p=score.provenance.parameters??{};
  if(isHandGrid(score.provenance.tempo_map_version)&&[p.manual_grid_bpm,p.manual_grid_beats_per_bar,p.manual_grid_anchor].every(v=>typeof v==='number'))
    return {bpm:p.manual_grid_bpm as number,beatsPerBar:p.manual_grid_beats_per_bar as number,anchor:p.manual_grid_anchor as number};
  const intervals=beats.slice(1).map((b,i)=>b.time-beats[i].time).filter(x=>x>0).sort((a,b)=>a-b);
  if(!intervals.length)return null;
  const beatsPerBar=Number(score.analysis.time_signature.split('/')[0])||Math.max(...beats.map(b=>b.beat));
  const down=beats.find(b=>b.beat===1)??beats[0];
  return {bpm:+(60/intervals[Math.floor(intervals.length/2)]).toFixed(1),beatsPerBar,anchor:+down.time.toFixed(3)};
}

export function validateGrid(grid:ConstantGrid,duration:number){
  if(!Number.isFinite(grid.bpm)||grid.bpm<20||grid.bpm>300)return '速度要在每分鐘 20–300 拍之間。';
  if(!Number.isInteger(grid.beatsPerBar)||grid.beatsPerBar<1||grid.beatsPerBar>12)return '每小節拍數要是 1–12 的整數。';
  if(!Number.isFinite(grid.anchor)||grid.anchor<0||grid.anchor>=duration)return `第一拍要在歌曲範圍內（0–${+duration.toFixed(1)} 秒）。`;
  return '';
}

export const gridSummary=(grid:ConstantGrid)=>
  `${tempoName(grid.bpm,grid.beatsPerBar)}・每拍 ${beatSeconds(grid).toFixed(2)} 秒・${meterName(grid.beatsPerBar)}・第 1 小節從 ${firstDownbeat(grid).toFixed(2)} 秒開始`;

/** What the saved beats are, in one line; a laid-out grid has no single tempo. */
export function gridText(score:SongScore){
  const grid=gridFromScore(score);if(!grid)return '';
  return score.provenance.tempo_map_version===BAR_MARKS_VERSION?`依標記的小節線排列・平均 ${tempoName(+(60/scoreBeatSeconds(score)).toFixed(1),grid.beatsPerBar)}（速度會變）・${meterName(grid.beatsPerBar)}・第 1 小節從 ${grid.anchor.toFixed(2)} 秒開始`:gridSummary(grid);
}

/** The grid in a few characters, for a report. */
export const gridShort=(grid:ConstantGrid)=>`${meterName(grid.beatsPerBar)} ${tempoName(grid.bpm,grid.beatsPerBar)} 從${+firstDownbeat(grid).toFixed(3)}`;

/** Farthest, in seconds, that the slower grid's beats sit from the other's; which beat is beat 1 makes no difference. */
export function beatGap(a:ConstantGrid,b:ConstantGrid,duration:number){
  const [slow,fast]=a.bpm<=b.bpm?[a,b]:[b,a],step=beatSeconds(slow),beat=beatSeconds(fast);
  let gap=0;
  for(let t=mod(slow.anchor,step);t<duration;t+=step)gap=Math.max(gap,Math.abs(mod(t-fast.anchor+beat/2,beat)-beat/2));
  return gap;
}

/** Rebuild only the beat grid; chords, melody and lyrics keep their seconds. */
export function applyConstantGrid(score:SongScore,grid:ConstantGrid):SongScore{
  return {...score,
    analysis:{...score.analysis,timing_status:'metered',bpm:grid.bpm*4/beatUnit(grid.beatsPerBar),time_signature:meterName(grid.beatsPerBar)},
    beats:buildGridBeats(grid,score.song.duration_seconds),
    provenance:{...score.provenance,tempo_map_version:MANUAL_GRID_VERSION,
      parameters:{...score.provenance.parameters,manual_grid_bpm:grid.bpm,manual_grid_beats_per_bar:grid.beatsPerBar,manual_grid_anchor:grid.anchor}}};
}

/** BPM from tap times (seconds); the median interval ignores one stray tap. */
export function tapTempo(times:number[]){
  if(times.length<4)return null;
  const intervals=times.slice(1).map((t,i)=>t-times[i]).filter(x=>x>0).sort((a,b)=>a-b);
  const median=intervals[Math.floor(intervals.length/2)];
  return median?+(60/median).toFixed(1):null;
}

export type GridClick={time:number;downbeat:boolean};
/** Clicks to schedule for [start, end); a bar start is accented. */
export const gridClicks=(beats:SongScore['beats'],start:number,end:number):GridClick[]=>
  beats.filter(b=>b.time>=start-EPS&&b.time<end-EPS).map(b=>({time:b.time,downbeat:b.beat===1}));

const clamp=(v:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,v));
/** Fine adjustment while listening: tempo to 0.01 BPM, first beat to 1 ms, both kept in range. */
export function nudgeGrid(grid:ConstantGrid,delta:{bpm?:number;anchor?:number},duration:number):ConstantGrid{
  return {...grid,bpm:+clamp(grid.bpm+(delta.bpm??0),20,300).toFixed(2),anchor:+clamp(grid.anchor+(delta.anchor??0),0,Math.max(0,duration-.001)).toFixed(3)};
}
const barSeconds=(grid:ConstantGrid)=>beatSeconds(grid)*grid.beatsPerBar;
/** Bar number at a time (0 = pickup before bar 1), same numbering as buildGridBeats. */
export const gridBarAt=(grid:ConstantGrid,time:number)=>Math.floor((time-firstDownbeat(grid)+EPS)/barSeconds(grid))+1;
/** Seconds covered by `count` bars from `bar`, clipped to the song. */
export function gridBarWindow(grid:ConstantGrid,bar:number,count:number,duration:number){
  const start=firstDownbeat(grid)+(bar-1)*barSeconds(grid);
  return {start:+Math.max(0,start).toFixed(6),end:+Math.min(duration,start+count*barSeconds(grid)).toFixed(6)};
}
