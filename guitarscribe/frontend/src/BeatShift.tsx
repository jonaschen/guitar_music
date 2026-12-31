import {useEffect,useRef,useState,type PointerEvent} from 'react';
import type {SongScore} from './types';
import {analysedTimes,type ChordTimes} from './barAlignment';
import {barPhaseSuggestion} from './barPhase';
import {gridFromScore} from './constantBeatGrid';
import {beatNumberAt,beatsInBar,moveChordsFromBar,moveChordsOverBars,shortBars} from './barShift';

const way=(beats:number)=>`往${beats<0?'左':'右'}移 ${Math.abs(beats)} 拍`;
type Props={score:SongScore;chordTimes?:ChordTimes;/** Where the song is stopped; undefined while it plays. */ at?:number;onCommit:(base:SongScore,next:SongScore)=>boolean};

/** PBI-18: a few bars of the song; the chords are dragged over fixed bar lines, whole beats at a time, for the whole song or from one bar on. */
export function BeatShift({score,chordTimes,at,onCommit}:Props){
  const perBar=beatsInBar(score),shown=Math.max(1,Math.round(8/perBar))*perBar,beats=score.beats;
  const step=(beats.at(-1)!.time-beats[0].time)/(beats.length-1);
  const [view,setView]=useState(at||score.song_range?.start||(score.chords[0]?.start??0)),[drag,setDrag]=useState<{x:number;now:number;width:number}|null>(null),[notice,setNotice]=useState('');
  /** First bar that moves; null for the whole song. */
  const [from,setFrom]=useState<number|null>(null);
  const own=useRef<SongScore|null>(null);
  useEffect(()=>{if(at)setView(at);},[at]);
  // What was said here no longer holds after any other change.
  useEffect(()=>{if(own.current!==score)setNotice('');},[score]);

  // A bar can only start the move when there is a bar before it to take up the difference.
  const starts=beats.flatMap((b,i)=>b.beat===1?[i]:[]),choices=starts.slice(1).map(i=>beats[i].measure);
  const first=from===null?null:choices.includes(from)?from:choices.at(-1)??null,firstTime=first===null?-Infinity:beats.find(b=>b.measure===first&&b.beat===1)!.time;
  const near=beats.reduce((a,b,i)=>Math.abs(b.time-view)<Math.abs(beats[a].time-view)-1e-6?i:a,0),leftBeat=near-(beats[near].beat-1),left=beats[near].time-(beats[near].beat-1)*step;
  const place=(time:number)=>(time-left)/step/shown*100;
  const beatWidth=(drag?.width??1)/shown,moved=drag?Math.max(-perBar+1,Math.min(perBar-1,(drag.now-drag.x)/beatWidth)):0,whole=Math.round(moved);
  /** The bar before the first moved one on the left, so that both sides show. */
  const showBefore=(bar:number,of=beats)=>{const i=of.findIndex(b=>b.measure===bar&&b.beat===1);let k=i-1;while(k>0&&of[k].beat!==1)k--;setView(of[Math.max(0,k)].time);};
  const choose=(bar:number|null)=>{setNotice('');setFrom(bar);if(bar!==null)showBefore(bar);};
  const here=()=>{const bar=beats[near].measure;return choices.includes(bar)?bar:choices[0];};
  const move=(right:number)=>{
    if(!right)return;
    const part=first===null?null:moveChordsFromBar(score,first,right),result=part??moveChordsOverBars(score,right);
    if('error' in result){setNotice(result.error);return;}
    own.current=result.score;
    if(!onCommit(score,result.score)){setNotice('工作譜已改變，請再拖一次。');return;}
    if(part&&'bar' in part){
      setFrom(part.bar);showBefore(part.bar,part.score.beats);
      setNotice(`第 ${first} 小節起已${way(right)}${part.short?`：交界的第 ${part.short.bar} 小節只有 ${part.short.beats} 拍`:'：交界的小節拍數完整'}。前面不變，和弦與原曲的時間也不變。可按「復原」還原。`);
      return;
    }
    // The same bar line stays at the left, now at another time in the song.
    setView(left-right*step);setNotice(`已${way(right)}：整首的小節線跟著改，和弦與原曲的時間不變。可按「復原」還原。`);
  };
  const down=(e:PointerEvent<HTMLDivElement>)=>{if(e.button!==0)return;e.currentTarget.setPointerCapture(e.pointerId);setNotice('');setDrag({x:e.clientX,now:e.clientX,width:e.currentTarget.getBoundingClientRect().width});};
  const heard=analysedTimes(score,chordTimes),short=shortBars(score),grid=gridFromScore(score);
  // From a bar on, only the chords up to the next short bar tell where beat 1 is.
  const nextShort=short.find(s=>first!==null&&s.bar>=first),until=nextShort?beats.filter(b=>b.measure<=nextShort.bar).at(-1)!.time:Infinity;
  const phase=!grid?null:first!==null?barPhaseSuggestion({...heard,song_range:null,chords:heard.chords.filter(c=>c.end>firstTime+1e-6&&c.start<until)},{...grid,bpm:60/step,anchor:firstTime}):short.length?null:barPhaseSuggestion(heard,grid),best=phase?.best??0;
  const end=left+shown*step,bar=beats[near].measure;
  const chords=score.chords.filter(c=>c.end>left-perBar*step&&c.start<end+perBar*step),stays=(c:SongScore['chords'][number])=>c.start<firstTime-step/2;
  const block=(c:SongScore['chords'][number])=><span key={c.id} className={`beat-shift-chord${stays(c)?' stays':''}`} style={{left:`${place(c.start)}%`,width:`${place(c.end)-place(c.start)}%`}}>{c.symbol}</span>;
  return <details className="beat-shift" role="group" aria-label="和弦左右移拍">
    <summary>和弦差一兩拍？左右拖拉</summary>
    <div className="beat-shift-scope">
      <label>移動範圍 <select aria-label="移動範圍" value={first===null?'all':'from'} disabled={!choices.length} onChange={e=>choose(e.target.value==='all'?null:here())}><option value="all">整首</option><option value="from">從某一小節到最後</option></select></label>
      {first!==null?<><button type="button" aria-label="從前一小節開始" disabled={first===choices[0]} onClick={()=>choose(choices[choices.indexOf(first)-1])}>−</button>
        <label>從第 <select aria-label="從第幾小節開始" value={first} onChange={e=>choose(Number(e.target.value))}>{choices.map(n=><option key={n} value={n}>{n}</option>)}</select> 小節</label>
        <button type="button" aria-label="從後一小節開始" disabled={first===choices.at(-1)} onClick={()=>choose(choices[choices.indexOf(first)+1])}>＋</button></>:null}
    </div>
    <div className="beat-shift-area" aria-label="左右拖拉和弦" onPointerDown={down} onPointerMove={e=>{const now=e.clientX;setDrag(d=>d&&{...d,now});}}
      onPointerUp={()=>{setDrag(null);move(whole);}} onPointerCancel={()=>setDrag(null)}>
      {Array.from({length:shown},(_,i)=>{const n=beatNumberAt(beats,leftBeat+i,perBar);return <span key={i} className={`beat-shift-line${n===1?' down':''}`} style={{left:`${i/shown*100}%`,width:`${100/shown}%`}}>{n}</span>;})}
      {first!==null?<div className="beat-shift-chords">{chords.filter(stays).map(block)}</div>:null}
      <div className="beat-shift-chords" style={{transform:`translateX(${moved/shown*100}%)`}}>{chords.filter(c=>!stays(c)).map(block)}</div>
    </div>
    <div className="beat-grid-actions">
      <button type="button" aria-label="和弦往左一拍" onClick={()=>move(-1)}>← 一拍</button><button type="button" aria-label="和弦往右一拍" onClick={()=>move(1)}>一拍 →</button>
      <button type="button" aria-label="看前面的小節" disabled={left<=beats[0].time+1e-6} onClick={()=>setView(left-shown*step)}>◀ 前面</button><button type="button" aria-label="看後面的小節" disabled={end>=beats.at(-1)!.time} onClick={()=>setView(end)}>後面 ▶</button>
    </div>
    {phase?.clear&&best?<p>{first===null?'':`第 ${first} 小節起，`}換和弦最常落在第 {best+1} 拍（{phase.counts[best]}/{phase.total} 次）。<button type="button" onClick={()=>move(best>perBar/2?perBar-best:-best)}>{`把第 ${best+1} 拍移到第 1 拍`}</button></p>:null}
    <p role="status">{drag&&whole?`放開：${way(whole)}`:notice||(first===null?`從第 ${bar} 小節開始顯示。把和弦拖到該在的拍子上，放開就整首一起移。`:`第 ${first} 小節起的和弦會一起移，前面（灰色）不動。`)}</p>
  </details>;
}
