import {useEffect, useRef, useState} from 'react';
import type {SongScore} from './types';
import {applyConstantGrid, beatSeconds, buildGridBeats, firstDownbeat, gridFromScore, gridSummary, tapTempo, validateGrid, type ConstantGrid} from './constantBeatGrid';

type Draft={bpm:string;beats:string;anchor:string};
const BEAT_CHOICES=[2,3,4,6];
const toDraft=(grid:ConstantGrid|null):Draft=>({bpm:grid?String(grid.bpm):'',beats:String(grid?.beatsPerBar??4),anchor:grid?String(+grid.anchor.toFixed(2)):''});
const parse=(draft:Draft):ConstantGrid=>({bpm:draft.bpm.trim()?Number(draft.bpm):NaN,beatsPerBar:Number(draft.beats),anchor:draft.anchor.trim()?Number(draft.anchor):NaN});

/** Always-visible beat grid line above the sheet; edit as a draft, apply as one undoable change. */
type Props={score:SongScore;playhead:number;playing:boolean;onListen:(from:number,beats:SongScore['beats'])=>void;onStopListen:()=>void;onCommit:(base:SongScore,next:SongScore)=>boolean};
export function BeatGridControl({score,playhead,playing,onListen,onStopListen,onCommit}:Props){
  const current=gridFromScore(score),duration=score.song.duration_seconds;
  const [draft,setDraft]=useState<Draft|null>(null),[notice,setNotice]=useState('');
  const base=useRef<SongScore|null>(null),taps=useRef<number[]>([]);
  const [tapCount,setTapCount]=useState(0),[listening,setListening]=useState(false);
  const wasPlaying=useRef(false);
  // Listening ends whenever playback stops, however it was stopped.
  useEffect(()=>{if(wasPlaying.current&&!playing)setListening(false);wasPlaying.current=playing;},[playing]);
  // Another change to the working score closes a stale draft instead of applying against a different base.
  useEffect(()=>{if(base.current&&base.current!==score){setDraft(null);base.current=null;}},[score]);

  const open=()=>{base.current=score;taps.current=[];setTapCount(0);setNotice('');setDraft(toDraft(current));};
  const close=()=>{base.current=null;setDraft(null);};
  const tap=()=>{
    const now=performance.now()/1000,list=[...taps.current.filter(t=>now-t<4),now].slice(-8);taps.current=list;setTapCount(list.length);
    const bpm=tapTempo(list);if(bpm!==null)setDraft(d=>d&&{...d,bpm:String(bpm)});
  };
  const grid=draft?parse(draft):null,error=grid?validateGrid(grid,duration):'';
  const bars=grid&&!error?Math.ceil((duration-firstDownbeat(grid))/(beatSeconds(grid)*grid.beatsPerBar)-1e-6):0;
  const heard=draft?(grid&&!error?grid:null):current;
  const listen=()=>{
    if(listening){onStopListen();setListening(false);return;}
    if(!heard)return;
    setListening(true);onListen(playhead>=duration?0:playhead,buildGridBeats(heard,duration));
  };
  const apply=()=>{
    if(!grid||error||!base.current)return;
    if(!onCommit(base.current,applyConstantGrid(base.current,grid))){close();setNotice('工作譜已改變，請重新設定拍格。');return;}
    close();setNotice('已套用拍格；可按「復原」一次還原。');
  };

  return <div className="beat-grid-control" role="group" aria-label="拍格">
    <p className="beat-grid-summary"><strong>拍格</strong> {current?gridSummary(current):'尚未設定拍格（目前只能用秒數看和弦）'}
      {heard?<button type="button" aria-pressed={listening} onClick={listen}>{listening?'停止對聽':'原曲＋拍子對聽'}</button>:null}
      {draft?null:<button type="button" onClick={open}>{current?'調整拍格':'設定拍格'}</button>}</p>
    {listening?<p className="beat-grid-listening">正在播放原曲＋拍子聲（沒有和弦音）；改了設定請重新對聽。</p>:null}
    {draft?<div className="beat-grid-editor">
      <label>速度（每分鐘拍數）<input type="number" inputMode="decimal" min={20} max={300} step={0.1} value={draft.bpm} onChange={e=>setDraft({...draft,bpm:e.target.value})}/></label>
      <button type="button" onClick={tap}>跟著音樂敲拍{tapCount?`（已敲 ${tapCount} 下${tapCount<4?'，至少 4 下':''}）`:''}</button>
      <label>每小節拍數<select value={draft.beats} onChange={e=>setDraft({...draft,beats:e.target.value})}>{BEAT_CHOICES.map(n=><option key={n} value={n}>{n}</option>)}</select></label>
      <label>第 1 小節第 1 拍（秒）<input type="number" inputMode="decimal" min={0} step={0.01} value={draft.anchor} onChange={e=>setDraft({...draft,anchor:e.target.value})}/></label>
      <button type="button" onClick={()=>setDraft({...draft,anchor:String(+playhead.toFixed(2))})}>設為目前播放位置（{playhead.toFixed(2)} 秒）</button>
      {error?<p role="alert">{error}</p>:<p role="status">預覽：每拍 {beatSeconds(grid!).toFixed(2)} 秒，第 1 小節從 {firstDownbeat(grid!).toFixed(2)} 秒開始，共 {bars} 小節。和弦時間不變，按「套用拍格」才會改。</p>}
      <div className="beat-grid-actions"><button type="button" className="primary-action" disabled={!!error} onClick={apply}>套用拍格</button><button type="button" onClick={close}>取消</button></div>
    </div>:notice?<p role="status">{notice}</p>:null}
  </div>;
}
