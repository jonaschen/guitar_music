import {useEffect, useState} from 'react';
import type {SongScore} from './types';
import {sourceJobId} from './scoreVersion';
import {validateGrid, type ConstantGrid} from './constantBeatGrid';

/** The steady grid closest to the analysed beats, with what supports it. Nothing is saved until the player applies it. */
export type GridSuggestion={grid:ConstantGrid;firstBeatSure:boolean;beatsOnGrid:number;beatsTotal:number};

function read(data:any,job:string,duration:number,offset:number):GridSuggestion|null{
  const s=data?.suggestion;
  if(!s||data.job_id!==job||data.duration_seconds!==duration||(data.source_start_seconds??0)!==offset)return null;
  const grid:ConstantGrid={bpm:s.bpm,beatsPerBar:s.beats_per_bar,anchor:s.anchor};
  if(validateGrid(grid,duration)||!Number.isInteger(s.beats_on_grid)||!Number.isInteger(s.beats_total))return null;
  return {grid,firstBeatSure:s.first_beat==='likely',beatsOnGrid:s.beats_on_grid,beatsTotal:s.beats_total};
}

/** Asks only for songs without a grid; older jobs work too, because their beats were kept. */
export function useGridSuggestion(score:SongScore|null,api:string){
  const job=score?.analysis.timing_status==='unmetered'?sourceJobId(score):undefined;
  const duration=score?.song.duration_seconds??0,offset=score?.song.source_start_seconds??0,key=`${job}:${duration}:${offset}`;
  const [loaded,setLoaded]=useState<{key:string;suggestion:GridSuggestion|null}|null>(null);
  useEffect(()=>{
    if(!job)return;
    const controller=new AbortController();
    void fetch(`${api}/api/v1/jobs/${encodeURIComponent(job)}/grid-suggestion`,{signal:controller.signal})
      .then(r=>r.ok?r.json():null).then(data=>{if(!controller.signal.aborted)setLoaded({key,suggestion:read(data,job,duration,offset)});})
      .catch(()=>{/* Without a suggestion the grid is set by ear, as before. */});
    return ()=>controller.abort();
  },[job,duration,offset,key,api]);
  return job&&loaded?.key===key?loaded.suggestion:null;
}
