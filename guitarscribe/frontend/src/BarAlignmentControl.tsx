import {useEffect, useState} from 'react';
import type {SongScore} from './types';
import {planBarAlignment, type AlignmentPlan, type ChordTimes} from './barAlignment';

/** Whole-song chord alignment to the bar grid: preview first, adopt as one undoable score change. */
export function BarAlignmentControl({score,chordTimes,onCommit}:{score:SongScore;chordTimes?:ChordTimes;onCommit:(base:SongScore,next:SongScore)=>boolean}){
  const [preview,setPreview]=useState<{base:SongScore;plan:AlignmentPlan}|null>(null);
  const [notice,setNotice]=useState(''),[error,setError]=useState('');
  // Any other score change makes a preview stale; never adopt against a different base.
  useEffect(()=>setPreview(p=>p&&p.base===score?p:null),[score]);

  const show=()=>{
    setNotice('');setError('');
    const plan=planBarAlignment(score,chordTimes);
    if('error' in plan){setError(plan.error);setPreview(null);return;}
    setPreview({base:score,plan});
  };
  const adopt=()=>{
    if(!preview)return;
    if(!onCommit(preview.base,preview.plan.score)){setPreview(null);setError('工作譜已改變，請重新預覽。');return;}
    setNotice(`已對齊 ${preview.plan.moved.length} 個和弦；可按「復原」一次還原。`);
    setPreview(null);
  };

  const plan=preview?.plan,changed=plan?plan.moved.length+plan.folded.length:0;
  const summary=plan?changed
    ?`${plan.fromAnalysis?'和弦時間從原始分析重新算起：':''}${plan.moved.length} 個和弦會對齊到拍子，最多移動 ${plan.maxShiftBeats.toFixed(1)} 拍`
      +(plan.folded.length?`；${plan.folded.length} 個短於一拍的和弦會併入前後（${plan.folded.map(f=>f.symbol).join('、')}）`:'')
      +(plan.keptManual?`；保留 ${plan.keptManual} 個手動指定`:'')+'。和弦名稱不變，按「採用對齊」才會改。'
    :'和弦都已經在拍子上，不需要對齊。':notice||'把和弦的開始與結束對齊到小節頭、半小節或拍子上（最多移動一拍），先預覽；手動指定的和弦不會動。';
  return <div className="bar-alignment" role="group" aria-label="和弦對齊小節">
    <button type="button" onClick={show}>預覽：和弦對齊小節</button>
    <p role="status">{summary}</p>
    {plan&&changed?<div className="beat-grid-actions"><button type="button" className="primary-action" onClick={adopt}>採用對齊</button><button type="button" onClick={()=>setPreview(null)}>取消</button></div>:null}
    {error?<p role="alert">{error}</p>:null}
  </div>;
}
