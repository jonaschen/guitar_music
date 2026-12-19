import {useMemo, useState} from 'react';
import type {SongScore} from './types';
import type {ChordEditScope} from './chordSlice';
import {insertionStarts} from './chordInsertion';
import {shiftByBeats} from './chordTiming';

type Props = {score:SongScore; scope:ChordEditScope; onInsert:(start:number,end:number,symbol:string)=>void; onClose:()=>void};

// Add a chord in a free part of one bar, on the beat grid (half-beat steps).
export function ChordInsertPanel({score,scope,onInsert,onClose}:Props){
  const starts=useMemo(()=>insertionStarts(score,scope),[score,scope]);
  const [beat,setBeat]=useState(starts[0]?.beat??1);
  const chosen=starts.find(o=>o.beat===beat)??starts[0];
  const [length,setLength]=useState(chosen?.maxBeats??1);
  const [name,setName]=useState('');
  const barName=scope.bar===0?'起始片段':`第 ${scope.bar} 小節`;
  if(!chosen)return <section className="compact-chord-editor" aria-label="加和弦"><h3>{barName}沒有空位</h3><button type="button" onClick={onClose}>關閉</button></section>;
  const lengths=Array.from({length:Math.round(chosen.maxBeats*2)},(_,i)=>(i+1)/2);
  const beats=Math.min(length,chosen.maxBeats);
  const add=()=>onInsert(chosen.time,shiftByBeats(score,chosen.time,beats),name);
  return <section className="compact-chord-editor" aria-label="加和弦">
    <h3>在{barName}加和弦</h3>
    <p>只能放在沒有和弦的位置，對齊拍格；加入後自動保存，可用「復原」取消。</p>
    <label>從第幾拍 <select aria-label="從第幾拍" value={chosen.beat} onChange={e=>{const next=Number(e.target.value);setBeat(next);const o=starts.find(x=>x.beat===next);if(o&&length>o.maxBeats)setLength(o.maxBeats);}}>
      {starts.map(o=><option key={o.beat} value={o.beat}>第 {o.beat} 拍</option>)}
    </select></label>
    <label>幾拍長 <select aria-label="幾拍長" value={beats} onChange={e=>setLength(Number(e.target.value))}>
      {lengths.map(n=><option key={n} value={n}>{n} 拍</option>)}
    </select></label>
    <label htmlFor="insert-chord-name">新和弦名稱</label>
    <input id="insert-chord-name" value={name} onChange={e=>setName(e.target.value)} placeholder="例如 C、Am、G7" onKeyDown={e=>{if(e.key==='Enter'&&name.trim())add();}}/>
    <div><button type="button" disabled={!name.trim()} onClick={add}>加入和弦</button><button type="button" onClick={onClose}>關閉</button></div>
  </section>;
}
