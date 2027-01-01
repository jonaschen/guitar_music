import {useEffect,useLayoutEffect,useRef,useState,type PointerEvent} from 'react';
import type {SongScore} from './types';
import {analysedTimes,type ChordTimes} from './barAlignment';
import {barPhaseSuggestion} from './barPhase';
import {BAR_MARKS_VERSION,gridFromScore} from './constantBeatGrid';
import {beatNumberAt,beatsInBar,moveChordsFromBar,moveChordsOverBars,shortBars} from './barShift';

const way=(beats:number)=>`往${beats<0?'左':'右'}移 ${Math.abs(beats)} 拍`;
/** The bars on show here, and the first one that moves; the sheet marks them. */
export type ShiftView={bars:number[];from:number|null;side:'left'|'right'};
type Props={score:SongScore;chordTimes?:ChordTimes;playhead:number;playing:boolean;onCommit:(base:SongScore,next:SongScore)=>boolean;
  onUndo:()=>void;onListen:(from:number)=>void;onStop:()=>void;/** Null while closed. */ onView:(view:ShiftView|null)=>void};
/** On a wide screen the controls stand beside the sheet; on a phone, below it. */
const SIDE='(min-width: 1000px)';
const sheetBar=(bar:number)=>document.querySelector<HTMLElement>(`.notation-sheet [data-bar="${bar}"]`);

/** PBI-18: a few bars of the song; the chords are dragged over fixed bar lines, whole beats at a time, for the whole song or from one bar on. */
export function BeatShift({score,chordTimes,playhead,playing,onCommit,onUndo,onListen,onStop,onView}:Props){
  const perBar=beatsInBar(score),shown=Math.max(1,Math.round(8/perBar))*perBar,beats=score.beats;
  const [view,setView]=useState(playhead||score.song_range?.start||(score.chords[0]?.start??0)),[drag,setDrag]=useState<{x:number;now:number;width:number}|null>(null),[notice,setNotice]=useState('');
  /** First bar that moves; null for the whole song. */
  const [from,setFrom]=useState<number|null>(null);
  const [side,setSide]=useState<'left'|'right'>(()=>{try{return localStorage.getItem('guitarscribe.shiftSide')==='left'?'left':'right';}catch{return 'right';}});
  const swap=()=>{const to=side==='left'?'right':'left';setSide(to);try{localStorage.setItem('guitarscribe.shiftSide',to);}catch{/* Works for this visit only. */}};
  /** Where the free part of the screen ends. */
  const bottomOf=()=>matchMedia(SIDE).matches?innerHeight:dock.current?.getBoundingClientRect().top??innerHeight;
  const [open,setOpen]=useState(false),[width,setWidth]=useState(300);
  const sizes=useRef(new Map<string,number>()),[,remeasure]=useState(0);
  const dock=useRef<HTMLDivElement>(null),area=useRef<HTMLDivElement>(null),details=useRef<HTMLDetailsElement>(null);
  const moves=useRef<{base:SongScore;next:SongScore;from:number|null;view:number}[]>([]),last=moves.current.filter(m=>m.next===score).at(-1);
  // What was said here no longer holds after any other change.
  useEffect(()=>{if(!last)setNotice('');},[score]);

  // A bar can only start the move when there is a bar before it to take up the difference.
  const starts=beats.flatMap((b,i)=>b.beat===1?[i]:[]),choices=starts.slice(1).map(i=>beats[i].measure);
  const first=from===null?null:choices.includes(from)?from:choices.at(-1)??null,firstTime=first===null?-Infinity:beats.find(b=>b.measure===first&&b.beat===1)!.time;
  const near=beats.reduce((a,b,i)=>Math.abs(b.time-view)<Math.abs(beats[a].time-view)-1e-6?i:a,0),leftBeat=near-(beats[near].beat-1);
  // Counted in beats, as on the sheet: the time between beats may change along the song.
  const firstStep=beats[1].time-beats[0].time,lastBeat=beats.length-1,lastStep=beats[lastBeat].time-beats[lastBeat-1].time;
  const timeAt=(i:number)=>i<0?beats[0].time+i*firstStep:i>lastBeat?beats[lastBeat].time+(i-lastBeat)*lastStep:beats[i].time;
  const beatOf=(time:number)=>{if(time<beats[0].time)return (time-beats[0].time)/firstStep;if(time>=beats[lastBeat].time)return lastBeat+(time-beats[lastBeat].time)/lastStep;
    const i=beats.findIndex(b=>b.time>time)-1;return i+(time-beats[i].time)/(beats[i+1].time-beats[i].time);};
  const left=timeAt(leftBeat),end=timeAt(leftBeat+shown),step=(end-left)/shown,place=(time:number)=>(beatOf(time)-leftBeat)/shown*100;
  const beatWidth=(drag?.width??1)/shown,moved=drag?Math.max(-perBar+1,Math.min(perBar-1,(drag.now-drag.x)/beatWidth)):0,whole=Math.round(moved);
  /** The bar before the first moved one on the left, so that both sides show. */
  const showBefore=(bar:number,of=beats)=>{const i=of.findIndex(b=>b.measure===bar&&b.beat===1);let k=i-1;while(k>0&&of[k].beat!==1)k--;setView(of[Math.max(0,k)].time);};
  const choose=(bar:number|null)=>{setNotice('');setFrom(bar);if(bar!==null)showBefore(bar);};
  /** The bar last heard when it is on the screen, else the first one on the screen. */
  const seen=()=>{
    const bottom=bottomOf(),visible=(e:Element)=>{const r=e.getBoundingClientRect();return r.top>=-1&&r.bottom<=bottom+1;};
    const heard=beats.filter(b=>b.time<=playhead+1e-6).at(-1)?.measure,element=heard===undefined||!playhead?null:sheetBar(heard);
    if(element&&visible(element))return heard!;
    const first=[...document.querySelectorAll<HTMLElement>('.notation-sheet [data-bar]')].find(visible);return first?Number(first.dataset.bar):null;
  };
  const here=()=>{const bar=seen()??beats[near].measure;return choices.includes(bar)?bar:choices[0];};
  // The strip shows what is being heard or read, unless a bar to start from was chosen.
  useEffect(()=>{if(playhead&&from===null&&!drag&&(playhead<left-1e-6||playhead>=end-1e-6))setView(playhead);},[playhead]);
  const onScreen=useRef(()=>{});onScreen.current=()=>{
    if(from!==null||drag||playing)return;
    const bottom=bottomOf(),rect=sheetBar(beats[near].measure)?.getBoundingClientRect();
    if(rect&&rect.bottom>0&&rect.top<bottom)return;
    const bar=seen(),beat=bar===null?undefined:beats.find(b=>b.measure===bar);if(beat)setView(beat.time);
  };
  useEffect(()=>{if(!open)return;let frame=0;const scroll=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>onScreen.current());};window.addEventListener('scroll',scroll,{passive:true});return()=>{cancelAnimationFrame(frame);window.removeEventListener('scroll',scroll);};},[open]);
  const bars=[...new Set(beats.slice(Math.max(0,leftBeat),leftBeat+shown).map(b=>b.measure))];
  useLayoutEffect(()=>{onView(open?{bars,from:first,side}:null);},[open,bars.join(),first,side]);
  useEffect(()=>()=>onView(null),[]);
  // And the sheet shows the same bars above this panel, so that the effect is seen while working here.
  useEffect(()=>{
    if(!open||playing)return;
    const target=sheetBar(first??bars[0])??sheetBar(bars[bars.length-1]),bottom=bottomOf(),rect=target?.getBoundingClientRect();
    if(rect&&(rect.top<8||rect.bottom>bottom-8))window.scrollBy({top:rect.top-Math.max(8,Math.min(80,(bottom-rect.height)/3)),behavior:'instant'});
  },[open,bars.join(),first,score]);
  useEffect(()=>{if(!open||!area.current)return;const watch=new ResizeObserver(([e])=>setWidth(e.contentRect.width||300));watch.observe(area.current);return()=>watch.disconnect();},[open]);
  const move=(right:number)=>{
    if(!right)return;
    const part=first===null?null:moveChordsFromBar(score,first,right),result=part??moveChordsOverBars(score,right);
    if('error' in result){setNotice(result.error);return;}
    moves.current=[...moves.current.slice(-49),{base:score,next:result.score,from,view}];
    if(!onCommit(score,result.score)){setNotice('工作譜已改變，請再拖一次。');return;}
    if(part&&'bar' in part){
      setFrom(part.bar);showBefore(part.bar,part.score.beats);
      setNotice(`第 ${first} 小節起已${way(right)}${part.short?`：交界的第 ${part.short.bar} 小節只有 ${part.short.beats} 拍`:'：交界的小節拍數完整'}。前面不變，和弦與原曲的時間也不變。${part.section?`最後一段「${part.section.name}」原本的小節已放不下，改從第 ${part.section.bar} 小節開始。`:''}可按「復原」還原。`);
      return;
    }
    // The same bar line stays at the left, now at another time in the song.
    setView(timeAt(leftBeat-right));setNotice(`已${way(right)}：整首的小節線跟著改，和弦與原曲的時間不變。${bars[0]>beats[0].measure+2?'前面的小節也一起移了；只想移後面，請按「復原」，再把範圍改成「從某一小節到最後」。':'可按「復原」還原。'}`);
  };
  const down=(e:PointerEvent<HTMLDivElement>)=>{if(e.button!==0)return;e.currentTarget.setPointerCapture(e.pointerId);setNotice('');setDrag({x:e.clientX,now:e.clientX,width:e.currentTarget.getBoundingClientRect().width});};
  const heard=analysedTimes(score,chordTimes),short=shortBars(score),grid=gridFromScore(score);
  // From a bar on, only the chords up to the next short bar tell where beat 1 is.
  const nextShort=short.find(s=>first!==null&&s.bar>=first),until=nextShort?beats.filter(b=>b.measure<=nextShort.bar).at(-1)!.time:Infinity;
  const phase=!grid||score.provenance.tempo_map_version===BAR_MARKS_VERSION?null:first!==null?barPhaseSuggestion({...heard,song_range:null,chords:heard.chords.filter(c=>c.end>firstTime+1e-6&&c.start<until)},{...grid,bpm:60/step,anchor:firstTime}):short.length?null:barPhaseSuggestion(heard,grid),best=phase?.best??0;
  const undo=()=>{if(!last)return;setFrom(last.from);setView(last.view);setNotice('');onUndo();};
  const chords=score.chords.filter(c=>c.end>left-perBar*step&&c.start<end+perBar*step),stays=(c:SongScore['chords'][number])=>c.start<firstTime-step/2;
  const block=(c:SongScore['chords'][number])=><span key={c.id} className={`beat-shift-chord${stays(c)?' stays':''}`} style={{left:`${place(c.start)}%`,width:`${place(c.end)-place(c.start)}%`}}/>;
  // The room a name takes is read off the screen: which font it gets, and when that arrives, cannot be told beforehand.
  const nameWidth=(name:string)=>sizes.current.get(name)??name.length*11+10;
  // Every name in full: one at either edge of the strip stands inside it, one that does not fit beside the last goes below it.
  const rows=[-Infinity,-Infinity],names=chords.flatMap(c=>{
    if(c.end<=left+1e-6||c.start>=end-1e-6)return [];
    const before=c.start<left-1e-6,text=c.symbol+(before?' —':''),x=Math.max(0,Math.min(place(c.start)/100*width,width-nameWidth(text))),row=x>=rows[0]-1?0:x>=rows[1]-1||rows[1]<=rows[0]?1:0;
    rows[row]=x+nameWidth(text);return [{c,text,row,at:x/width*100}];
  });
  const name=({c,text,row,at}:typeof names[number])=><span key={`n${c.id}`} className={`beat-shift-name${stays(c)?' stays':''}`} style={{left:`${at}%`,top:row*24}}>{text}</span>;
  useLayoutEffect(()=>{
    let changed=false;for(const e of area.current?.querySelectorAll<HTMLElement>('.beat-shift-name')??[]){const w=Math.ceil(e.getBoundingClientRect().width)+3,text=e.textContent??'';if(w>3&&sizes.current.get(text)!==w){sizes.current.set(text,w);changed=true;}}
    if(changed)remeasure(n=>n+1);
  });
  useEffect(()=>{const again=()=>remeasure(n=>n+1);document.fonts?.addEventListener('loadingdone',again);return()=>document.fonts?.removeEventListener('loadingdone',again);},[]);
  return <details className="beat-shift" role="group" aria-label="和弦左右移拍" ref={details} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>和弦差一兩拍？左右拖拉</summary>
    <div className={`beat-shift-dock ${side}`} ref={dock}>
    <div className="beat-shift-scope">
      <label><span>移動範圍 </span><select aria-label="移動範圍" value={first===null?'all':'from'} disabled={!choices.length} onChange={e=>choose(e.target.value==='all'?null:here())}><option value="all">整首</option><option value="from">從某一小節到最後</option></select></label>
      {first!==null?<div className="beat-shift-scope beat-shift-from"><button type="button" aria-label="從前一小節開始" disabled={first===choices[0]} onClick={()=>choose(choices[choices.indexOf(first)-1])}>−</button>
        <label><select aria-label="從第幾小節開始" value={first} onChange={e=>choose(Number(e.target.value))}>{choices.map(n=><option key={n} value={n}>第 {n} 小節</option>)}</select></label>
        <button type="button" aria-label="從後一小節開始" disabled={first===choices.at(-1)} onClick={()=>choose(choices[choices.indexOf(first)+1])}>＋</button>
        <button type="button" aria-label="改從畫面上的小節" onClick={()=>choose(here())}>畫面上的</button></div>:null}
      <button type="button" className="beat-shift-close" onClick={()=>{if(details.current)details.current.open=false;}}>收起</button>
    </div>
    <div className="beat-shift-area" ref={area} aria-label="左右拖拉和弦" onPointerDown={down} onPointerMove={e=>{const now=e.clientX;setDrag(d=>d&&{...d,now});}}
      onPointerUp={()=>{setDrag(null);move(whole);}} onPointerCancel={()=>setDrag(null)}>
      {Array.from({length:shown},(_,i)=>{const n=beatNumberAt(beats,leftBeat+i,perBar);return <span key={i} className={`beat-shift-line${n===1?' down':''}`} style={{left:`${i/shown*100}%`,width:`${100/shown}%`}}>{n}{n===1&&beats[leftBeat+i]?<b>第 {beats[leftBeat+i].measure} 小節</b>:null}</span>;})}
      {first!==null?<div className="beat-shift-chords">{chords.filter(stays).map(block)}{names.filter(n=>stays(n.c)).map(name)}</div>:null}
      <div className="beat-shift-chords" style={{transform:`translateX(${moved/shown*100}%)`}}>{chords.filter(c=>!stays(c)).map(block)}{names.filter(n=>!stays(n.c)).map(name)}</div>
      {playhead>left&&playhead<end?<span className="beat-playhead" style={{left:`${place(playhead)}%`}}/>:null}
    </div>
    <div className="beat-grid-actions">
      <button type="button" aria-label="和弦往左一拍" onClick={()=>move(-1)}>← 一拍</button><button type="button" aria-label="和弦往右一拍" onClick={()=>move(1)}>一拍 →</button><button type="button" disabled={!last} aria-label="復原移拍" onClick={undo}>復原</button>
      <button type="button" onClick={()=>playing?onStop():onListen(Math.max(0,left))}>{playing?'停止':'從這裡聽'}</button>
      <button type="button" aria-label="看前面的小節" disabled={left<=beats[0].time+1e-6} onClick={()=>setView(timeAt(leftBeat-shown))}>◀</button><button type="button" aria-label="看後面的小節" disabled={end>=beats.at(-1)!.time} onClick={()=>setView(end)}>▶</button>
    </div>
    {phase?.clear&&best?<p>{first===null?'':`第 ${first} 小節起，`}換和弦最常落在第 {best+1} 拍（{phase.counts[best]}/{phase.total} 次）。<button type="button" onClick={()=>move(best>perBar/2?perBar-best:-best)}>{`把第 ${best+1} 拍移到第 1 拍`}</button></p>:null}
    <p role="status">{drag&&whole?`放開：${way(whole)}`:notice||(first===null?'整首會一起移。只有後面錯位時，移動範圍請選「從某一小節到最後」。':`第 ${first} 小節起的和弦會一起移，前面（灰色）不動。`)}</p>
    <button type="button" className="beat-shift-swap" onClick={swap}>{side==='left'?'移到右側':'移到左側'}</button>
    </div>
  </details>;
}
