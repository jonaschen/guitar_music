import type {SongScore} from './types';
import {gridFromScore, gridSummary} from './constantBeatGrid';

/** Always-visible beat grid line above the sheet; tuning happens on the beat-grid page. */
export function BeatGridControl({score,onOpen}:{score:SongScore;onOpen:()=>void}){
  const current=gridFromScore(score);
  return <div className="beat-grid-control" role="group" aria-label="拍格">
    <p className="beat-grid-summary"><strong>拍格</strong> {current?gridSummary(current):'尚未設定拍格（目前只能用秒數看和弦）'}
      <button type="button" onClick={onOpen}>{current?'調整拍格':'設定拍格'}</button></p>
  </div>;
}
