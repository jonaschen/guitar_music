import type {SongScore} from './types';
import {gridFromScore, gridSummary, meterName, tempoName} from './constantBeatGrid';
import {shortBars} from './barShift';
import type {GridSuggestion} from './gridSuggestion';

/** Always-visible beat grid line above the sheet; tuning happens on the beat-grid page. */
export function BeatGridControl({score,suggestion,onOpen}:{score:SongScore;suggestion:GridSuggestion|null;onOpen:()=>void}){
  const current=gridFromScore(score);
  const short=current?shortBars(score):[],uneven=!short.length?'':short.length>3?`・共 ${short.length} 個小節拍數較少`:short.map(s=>`・第 ${s.bar} 小節 ${s.beats} 拍`).join('');
  const offer=suggestion?`。有建議拍格：${meterName(suggestion.grid.beatsPerBar)}・${tempoName(suggestion.grid.bpm,suggestion.grid.beatsPerBar)}，可先試聽再套用`:'';
  return <div className="beat-grid-control" role="group" aria-label="拍格">
    <p className="beat-grid-summary"><strong>拍格</strong> {current?`${gridSummary(current)}${uneven}${suggestion?'。另有建議拍格，可先試聽比較':''}`:`尚未設定拍格（目前只能用秒數看和弦）${offer}`}
      <button type="button" onClick={onOpen}>{current?'調整拍格':'設定拍格'}</button></p>
  </div>;
}
