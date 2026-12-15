import {useEffect, useRef, useState} from 'react';
import type {SongScore} from './types';

type Level='simple'|'standard';
type Plan={level:Level;score:SongScore;kept_manual_ids:string[];changed:{id:string;start:number;end:number;before:string;after:string}[]};
// Real songs only change at 'simple' (standard matched 0 of 3,151 Chordino chords), so offer one choice.
const LEVELS:[Level,string][]=[['simple','預覽：簡化為基本三和弦']];

/** Whole-song simplified chords: preview first, adopt as one undoable score change. */
export function ChordSimplificationControl({score,apiBase,onCommit}:{score:SongScore;apiBase:string;onCommit:(base:SongScore,next:SongScore)=>boolean}) {
  const current=useRef(score);current.current=score;
  const request=useRef<AbortController|null>(null);
  const [preview,setPreview]=useState<{base:SongScore;plan:Plan}|null>(null);
  const [pending,setPending]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  // Any other score change makes a preview stale; never adopt against a different base.
  useEffect(()=>{request.current?.abort();setPending(false);setPreview(p=>p&&p.base===score?p:null);return()=>request.current?.abort();},[score]);

  async function load(level:Level){
    const controller=new AbortController();request.current?.abort();request.current=controller;
    const base=score,obsolete=()=>controller.signal.aborted||current.current!==base;
    setPending(true);setError('');setNotice('');setPreview(null);
    try{
      const response=await fetch(`${apiBase}/scores/chord-simplification`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({score:base,level}),signal:controller.signal});
      if(!response.ok)throw new Error();
      const plan=await response.json() as Plan;
      if(!obsolete())setPreview({base,plan});
    }catch{if(!obsolete())setError('無法產生簡化候選，原譜沒有改變。');}
    finally{if(!obsolete())setPending(false);}
  }
  function adopt(){
    if(!preview)return;
    const {changed,kept_manual_ids}=preview.plan;
    if(!onCommit(preview.base,preview.plan.score)){setPreview(null);setError('工作譜已改變，請重新預覽。');return;}
    setPreview(null);
    setNotice(`已簡化 ${changed.length} 個和弦${kept_manual_ids.length?`，保留 ${kept_manual_ids.length} 個手動指定`:''}；可按「復原」一次還原。`);
  }

  const plan=preview?.plan;
  const pairs=new Map<string,number>();
  for(const item of plan?.changed??[])pairs.set(`${item.before} → ${item.after}`,(pairs.get(`${item.before} → ${item.after}`)??0)+1);
  const kept=plan?.kept_manual_ids.length?`，保留 ${plan.kept_manual_ids.length} 個手動指定`:'';
  return <div className="chord-simplification" role="group" aria-label="和弦簡化候選">
    {LEVELS.map(([level,label])=><button key={level} type="button" disabled={pending} onClick={()=>void load(level)}>{label}</button>)}
    <p className="performance-draft-status" role="status">{pending?'正在產生簡化候選…':plan
      ? plan.changed.length?`${plan.changed.length} 個和弦會改成較簡單的寫法${kept}。時間不變，確認後才套用。`:`目前沒有需要簡化的和弦${kept}。`
      : notice||'把七和弦、延伸音和低音記號簡化成基本三和弦（保留大、小、減、增、sus），先預覽，不重跑分析；手動指定的和弦不會改。'}</p>
    {plan&&plan.changed.length?<>
      <ul aria-label="簡化前後對照">{[...pairs].map(([pair,count])=><li key={pair}>{pair}（{count} 次）</li>)}</ul>
      <button type="button" onClick={adopt}>採用簡化</button>
      <button type="button" onClick={()=>setPreview(null)}>取消</button>
    </>:null}
    {error?<p role="alert">{error}</p>:null}
  </div>;
}
