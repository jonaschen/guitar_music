import {useEffect,useRef,useState,type PointerEvent} from 'react';
import type {SongScore} from './types';
import {analysedTimes,type ChordTimes} from './barAlignment';
import {barPhaseSuggestion} from './barPhase';
import {gridFromScore} from './constantBeatGrid';
import {beatsInBar,moveChordsOverBars} from './barShift';

const way=(beats:number)=>`往${beats<0?'左':'右'}移 ${Math.abs(beats)} 拍`;
type Props={score:SongScore;chordTimes?:ChordTimes;/** Where the song is stopped; undefined while it plays. */ at?:number;onCommit:(base:SongScore,next:SongScore)=>boolean};

/** PBI-18: a few bars of the song; the chords are dragged over fixed bar lines, whole beats at a time, for the whole song at once. */
export function BeatShift({score,chordTimes,at,onCommit}:Props){
  const perBar=beatsInBar(score),shown=Math.max(1,Math.round(8/perBar))*perBar,beats=score.beats;
  const step=(beats.at(-1)!.time-beats[0].time)/(beats.length-1);
  const [view,setView]=useState(at||score.song_range?.start||(score.chords[0]?.start??0)),[drag,setDrag]=useState<{x:number;now:number;width:number}|null>(null),[notice,setNotice]=useState('');
  const own=useRef<SongScore|null>(null);
  useEffect(()=>{if(at)setView(at);},[at]);
  // What was said here no longer holds after any other change.
  useEffect(()=>{if(own.current!==score)setNotice('');},[score]);

  const near=beats.reduce((a,b)=>Math.abs(b.time-view)<Math.abs(a.time-view)-1e-6?b:a),left=near.time-(near.beat-1)*step;
  const place=(time:number)=>(time-left)/step/shown*100;
  const beatWidth=(drag?.width??1)/shown,moved=drag?Math.max(-perBar+1,Math.min(perBar-1,(drag.now-drag.x)/beatWidth)):0,whole=Math.round(moved);
  const move=(right:number)=>{
    if(!right)return;
    const result=moveChordsOverBars(score,right);
    if('error' in result){setNotice(result.error);return;}
    own.current=result.score;
    if(!onCommit(score,result.score)){setNotice('工作譜已改變，請再拖一次。');return;}
    // The same bar line stays at the left, now at another time in the song.
    setView(left-right*step);setNotice(`已${way(right)}：整首的小節線跟著改，和弦與原曲的時間不變。可按「復原」還原。`);
  };
  const down=(e:PointerEvent<HTMLDivElement>)=>{if(e.button!==0)return;e.currentTarget.setPointerCapture(e.pointerId);setNotice('');setDrag({x:e.clientX,now:e.clientX,width:e.currentTarget.getBoundingClientRect().width});};
  const grid=gridFromScore(score),phase=grid&&barPhaseSuggestion(analysedTimes(score,chordTimes),grid),best=phase?.best??0;
  const end=left+shown*step,bar=near.measure;
  return <details className="beat-shift" role="group" aria-label="和弦左右移拍">
    <summary>和弦整個差一兩拍？左右拖拉</summary>
    <div className="beat-shift-area" aria-label="左右拖拉和弦" onPointerDown={down} onPointerMove={e=>{const now=e.clientX;setDrag(d=>d&&{...d,now});}}
      onPointerUp={()=>{setDrag(null);move(whole);}} onPointerCancel={()=>setDrag(null)}>
      {Array.from({length:shown},(_,i)=><span key={i} className={`beat-shift-line${i%perBar?'':' down'}`} style={{left:`${i/shown*100}%`,width:`${100/shown}%`}}>{i%perBar+1}</span>)}
      <div className="beat-shift-chords" style={{transform:`translateX(${moved/shown*100}%)`}}>
        {score.chords.filter(c=>c.end>left-perBar*step&&c.start<end+perBar*step).map(c=><span key={c.id} className="beat-shift-chord" style={{left:`${place(c.start)}%`,width:`${place(c.end)-place(c.start)}%`}}>{c.symbol}</span>)}
      </div>
    </div>
    <div className="beat-grid-actions">
      <button type="button" aria-label="和弦往左一拍" onClick={()=>move(-1)}>← 一拍</button><button type="button" aria-label="和弦往右一拍" onClick={()=>move(1)}>一拍 →</button>
      <button type="button" aria-label="看前面的小節" disabled={left<=beats[0].time+1e-6} onClick={()=>setView(left-shown*step)}>◀ 前面</button><button type="button" aria-label="看後面的小節" disabled={end>=beats.at(-1)!.time} onClick={()=>setView(end)}>後面 ▶</button>
    </div>
    {phase?.clear&&best?<p>換和弦最常落在第 {best+1} 拍（{phase.counts[best]}/{phase.total} 次）。<button type="button" onClick={()=>move(best>perBar/2?perBar-best:-best)}>{`把第 ${best+1} 拍移到第 1 拍`}</button></p>:null}
    <p role="status">{drag&&whole?`放開：${way(whole)}`:notice||`從第 ${bar} 小節開始顯示。把和弦拖到該在的拍子上，放開就整首一起移。`}</p>
  </details>;
}
