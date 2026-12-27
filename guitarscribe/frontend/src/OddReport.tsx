import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {sendActivity,type ActivityEvent} from './activityLog';

// PBI-16b: one tap while playing notes where the player is and which saved version is open. That is enough to
// open the same place in a private copy later, so no screenshot or description is needed.
type Where=Record<string,string|number|boolean|null|undefined>;
const readers:{level:number;read:{current:()=>Where}}[]=[];
/** What a page knows about where the player is. A page (level 1) adds to, or replaces, what the app around it (level 0) says. */
export function useReportContext(read:()=>Where,level=1){
  const latest=useRef(read);latest.current=read;
  useEffect(()=>{const own={level,read:latest};readers.push(own);return()=>{readers.splice(readers.indexOf(own),1);};},[level]);
}

const KINDS=['和弦','拍子','聲音','畫面'];
const clock=(t:number)=>`${Math.floor(t/60)}:${String(Math.floor(t%60)).padStart(2,'0')}`;
function snapshot():ActivityEvent{
  const params=new URLSearchParams(window.location.search),audio=[...document.querySelectorAll('audio')].find(a=>a.currentTime>0);
  const where:Where=[...readers].sort((a,b)=>a.level-b.level).reduce((all,r)=>({...all,...r.read.current()}),{page:params.get('practice')??'chords',at:audio?.currentTime,play:audio?!audio.paused:undefined} as Where);
  if(typeof where.at==='number')where.at=+where.at.toFixed(2);
  // The address names the song even on a page whose song has not loaded, or failed to.
  return {j:params.get('job')?.slice(0,8),...where,t:'report',id:Math.random().toString(36).slice(2,6).padEnd(4,'0'),w:window.innerWidth,h:window.innerHeight};
}

export function OddReport(){
  const [report,setReport]=useState<ActivityEvent|null>(null),[state,setState]=useState<'sending'|'kept'|'failed'>('sending');
  const [note,setNote]=useState(''),[kinds,setKinds]=useState<string[]>([]),[writing,setWriting]=useState(false),[text,setText]=useState('');
  const send=async(event:ActivityEvent)=>{setReport(event);setState('sending');setState(await sendActivity(event)?'kept':'failed');};
  const start=()=>{setNote('');setKinds([]);setWriting(false);setText('');void send(snapshot());};
  const add=async(more:{k?:string;s?:string})=>{setNote('');const ok=await sendActivity({t:'report_note',id:String(report!.id),...more});
    setNote(ok?'補充已送出。':'補充沒有送出去，請再試一次。');if(!ok)return;if(more.k)setKinds(old=>[...old,more.k!]);else{setText('');setWriting(false);}};
  const cancel=()=>{void sendActivity({t:'report_cancel',id:String(report!.id)});setReport(null);};
  // The report is already kept, so the strip need not be closed by hand in the middle of a song.
  useEffect(()=>{if(state!=='kept'||writing||!report)return;const timer=window.setTimeout(()=>setReport(null),15000);return()=>window.clearTimeout(timer);},[state,writing,report,note]);
  const place=report?[report.bar===undefined?'':report.bar===0?'起始片段':`Bar ${report.bar}`,typeof report.at==='number'?clock(report.at):'',report.chord].filter(Boolean).join('・'):'';
  return <>
    <button type="button" className="odd-report-button" title="記下現在的位置和設定，之後可以重現" onClick={start}>這裡怪怪的</button>
    {report?createPortal(<section className="odd-report" role="region" aria-label="回報這裡怪怪的">
      <div className="odd-report-row">{state==='failed'?<p role="alert">沒有送出去，請確認連線後再送一次。</p>:<p role="status">{state==='sending'?'正在記下…':`已記下${place?`：${place}`:''}。${note||'哪裡怪？'}`}</p>}
        <button type="button" onClick={()=>setReport(null)}>關閉</button></div>
      {state==='failed'?<div className="odd-report-row"><button type="button" onClick={()=>void send(report)}>再送一次</button></div>:null}
      {state==='kept'?<div className="odd-report-row">{KINDS.map(k=><button key={k} type="button" aria-pressed={kinds.includes(k)} disabled={kinds.includes(k)} onClick={()=>void add({k})}>{k}</button>)}
        <button type="button" aria-expanded={writing} onClick={()=>setWriting(!writing)}>補一句</button><button type="button" onClick={cancel}>按錯了</button></div>:null}
      {state==='kept'&&writing?<form className="odd-report-row" onSubmit={e=>{e.preventDefault();if(text.trim())void add({s:text.trim()});}}>
        <input aria-label="補一句" autoFocus value={text} maxLength={200} placeholder="會記在你的私人雲端紀錄，約保留 30 天" onChange={e=>setText(e.target.value)}/><button type="submit" disabled={!text.trim()}>送出</button></form>:null}
    </section>,document.body):null}
  </>;
}
