import {ONES, jianpuOne} from './jianpuTune';
import type {SongScore} from './types';

/** Choices for listening to written jianpu: alone or over the recording, and which note 1 is. */
export function TuneControls({score,within,withSource,onWithSource,onOne}:{score:SongScore;/** Bar name when shown inside a bar's editor. */within?:string;
  withSource:boolean;/** Missing when the recording is unavailable. */onWithSource?:(on:boolean)=>void;onOne:(name:string)=>void}){
  const one=jianpuOne(score);
  return <>
    <label className="tune-check"><input type="checkbox" aria-label={within?'試聽時同時放原曲':'聽簡譜時同時放原曲'} checked={withSource&&!!onWithSource} disabled={!onWithSource} onChange={e=>onWithSource?.(e.target.checked)}/>同時放原曲</label>
    <label title="和原曲音高不同時，換一個試試">1＝<select aria-label={within?`${within} 簡譜的 1 是哪個音`:'簡譜的 1 是哪個音'} value={one.name} onChange={e=>onOne(e.target.value)}>
      {ONES.map(n=><option key={n} value={n}>{n}{!one.chosen&&n===one.name?'（推估）':''}</option>)}</select></label>
  </>;
}
