import {useEffect, useState} from 'react';
import type {SongScore} from './types';
import {sourceJobId} from './scoreVersion';
import type {ChordTimes} from './barAlignment';
import {BAR_MARKS_VERSION, beatGap, beatSeconds, gridFromScore, isHandGrid, validateGrid, type ConstantGrid} from './constantBeatGrid';

/** The steady grid closest to the analysed beats, with what supports it. Nothing is saved until the player applies it. */
export type GridSuggestion={grid:ConstantGrid;firstBeatSure:boolean;beatsOnGrid:number;beatsBetween:number;beatsTotal:number;
  /** Seconds where the analysed beats miss the grid: the places to listen to first. */
  offRanges:[number,number][]};

type Loaded={suggestion:GridSuggestion|null;chordTimes?:ChordTimes};
const isRange=(r:any)=>Array.isArray(r)&&r.length===2&&r.every(Number.isFinite)&&r[0]<r[1];

function read(data:any,job:string,duration:number,offset:number):Loaded{
  if(data?.job_id!==job||data.duration_seconds!==duration||(data.source_start_seconds??0)!==offset)return {suggestion:null};
  const times=data.chord_times;
  return {suggestion:readGrid(data.suggestion,duration),chordTimes:times&&typeof times==='object'&&Object.values(times).every(isRange)?times:undefined};
}

function readGrid(s:any,duration:number):GridSuggestion|null{
  if(!s)return null;
  const grid:ConstantGrid={bpm:s.bpm,beatsPerBar:s.beats_per_bar,anchor:s.anchor};
  if(validateGrid(grid,duration)||!Number.isInteger(s.beats_on_grid)||!Number.isInteger(s.beats_total))return null;
  const between=s.beats_between??0,off=s.off_ranges??[];
  if(!Number.isInteger(between)||!Array.isArray(off)||!off.every(isRange))return null;
  return {grid,firstBeatSure:s.first_beat==='likely',beatsOnGrid:s.beats_on_grid,beatsBetween:between,beatsTotal:s.beats_total,offRanges:off};
}

/** A hand-set grid is only worth questioning when its beats clearly miss the analysed ones. */
function alreadyOnBeats(score:SongScore,grid:ConstantGrid){
  const saved=gridFromScore(score);
  return !!saved&&beatGap(saved,grid,score.song.duration_seconds)<=Math.min(.07,.2*beatSeconds(saved),.2*beatSeconds(grid));
}

/** Asks for songs without a grid or with one set by hand; older jobs work too, because their beats were kept. */
export function useGridSuggestion(score:SongScore|null,api:string):Loaded{
  // Laid out by hand from the recording: only the analysed chord times are still of use.
  const marked=score?.provenance.tempo_map_version===BAR_MARKS_VERSION;
  const asks=score?.analysis.timing_status==='unmetered'||isHandGrid(score?.provenance.tempo_map_version)||marked;
  const job=score&&asks?sourceJobId(score):undefined;
  const duration=score?.song.duration_seconds??0,offset=score?.song.source_start_seconds??0,key=`${job}:${duration}:${offset}`;
  const [loaded,setLoaded]=useState<{key:string;data:Loaded}|null>(null);
  useEffect(()=>{
    if(!job)return;
    const controller=new AbortController();
    void fetch(`${api}/api/v1/jobs/${encodeURIComponent(job)}/grid-suggestion`,{signal:controller.signal})
      .then(r=>r.ok?r.json():null).then(data=>{if(!controller.signal.aborted)setLoaded({key,data:read(data,job,duration,offset)});})
      .catch(()=>{/* Without a suggestion the grid is set by ear, as before. */});
    return ()=>controller.abort();
  },[job,duration,offset,key,api]);
  const {suggestion,chordTimes}=job&&loaded?.key===key?loaded.data:{suggestion:null,chordTimes:undefined};
  return {suggestion:score&&suggestion&&!marked&&!alreadyOnBeats(score,suggestion.grid)?suggestion:null,chordTimes};
}
