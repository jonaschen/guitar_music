import {useEffect, useRef, useState} from 'react';
import type {SongScore} from './types';
import {beatSeconds, buildGridBeats, gridBarAt, gridBarWindow, gridFromScore, gridSummary, nudgeGrid, tapTempo, validateGrid, type ConstantGrid} from './constantBeatGrid';

const BEAT_CHOICES=[2,3,4,6],LOOP_CHOICES=[2,4,8];
const fmt=(v:number,d:number)=>String(+v.toFixed(d));
type Range={start:number;end:number;from:number};
type Props={score:SongScore;playhead:number;playing:boolean;
  onPlay:(range:Range,beats:SongScore['beats'])=>void;onStop:()=>void;
  /** Every valid adjustment goes straight into the working score. */
  onChange:(grid:ConstantGrid)=>void;onClose:()=>void};

/** Beat-grid page: tune tempo, then the first beat, against a looping metronome over the original. */
export function BeatGridPage({score,playhead,playing,onPlay,onStop,onChange,onClose}:Props){
  const duration=score.song.duration_seconds,saved=gridFromScore(score);
  const [grid,setGrid]=useState<ConstantGrid>(()=>saved??{bpm:score.analysis.bpm>0?+score.analysis.bpm.toFixed(2):120,beatsPerBar:Number(score.analysis.time_signature.split('/')[0])||4,anchor:0});
  const [text,setText]=useState({bpm:fmt(grid.bpm,2),anchor:fmt(grid.anchor,3)});
  const [loopBar,setLoopBar]=useState(()=>Math.max(1,saved?gridBarAt(saved,playhead):1)),[loopBars,setLoopBars]=useState(4);
  const [listening,setListening]=useState(false),[taps,setTaps]=useState<number[]>([]);
  const wasPlaying=useRef(false),playheadRef=useRef(playhead);playheadRef.current=playhead;
  useEffect(()=>{if(wasPlaying.current&&!playing)setListening(false);wasPlaying.current=playing;},[playing]);

  const draft:ConstantGrid={...grid,bpm:Number(text.bpm),anchor:Number(text.anchor)};
  const error=text.bpm.trim()&&text.anchor.trim()?validateGrid(draft,duration):'請填入速度與第一拍。';
  const heard=error?grid:draft;
  const window_=gridBarWindow(heard,loopBar,loopBars,duration);

  const set=(next:ConstantGrid)=>{setGrid(next);setText({bpm:fmt(next.bpm,2),anchor:fmt(next.anchor,3)});onChange(next);};
  const typed=(field:'bpm'|'anchor',value:string)=>{
    const nextText={...text,[field]:value};setText(nextText);
    const next={...grid,bpm:Number(nextText.bpm),anchor:Number(nextText.anchor)};
    if(nextText.bpm.trim()&&nextText.anchor.trim()&&!validateGrid(next,duration)){setGrid(next);onChange(next);}
  };
  const nudge=(delta:{bpm?:number;anchor?:number})=>set(nudgeGrid(heard,delta,duration));
  const tap=()=>{
    const now=performance.now()/1000,list=[...taps.filter(t=>now-t<4),now].slice(-8);setTaps(list);
    const bpm=tapTempo(list);if(bpm!==null)set(nudgeGrid({...heard,bpm},{},duration));
  };

  // While listening, any change restarts the loop from where the music is, with clicks from the new grid.
  const key=`${heard.bpm}|${heard.beatsPerBar}|${heard.anchor}|${window_.start}|${window_.end}`;
  useEffect(()=>{
    if(!listening)return;
    const timer=setTimeout(()=>{
      const at=playheadRef.current,from=at>=window_.start&&at<window_.end?at:window_.start;
      onPlay({...window_,from},buildGridBeats(heard,duration));
    },120);
    return()=>clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[listening,key]);
  const toggle=()=>{if(listening){setListening(false);onStop();}else setListening(true);};
  const lastBar=gridBarAt(heard,duration-1e-3);
  const nowBar=gridBarAt(heard,playhead),barStart=gridBarWindow(heard,nowBar,1,Infinity).start;
  const nowBeat=Math.min(heard.beatsPerBar-1,Math.max(0,Math.floor((playhead-barStart)/beatSeconds(heard)+1e-6)));

  return <section className="beat-grid-page" aria-label="拍格設定">
    <header className="beat-grid-page-head">
      <h2>拍格</h2>
      <button type="button" className="primary-action" onClick={()=>{if(listening)onStop();onClose();}}>回到和弦譜</button>
    </header>
    <p role="status">{saved?gridSummary(saved):'尚未設定拍格：先按「播放循環」聽，再調速度和第一拍。'}</p>
    <ol className="beat-grid-steps">
      <li>先調<strong>速度</strong>，讓拍子聲和音樂一樣快（不再越來越前或越後）。</li>
      <li>再調<strong>第一拍</strong>，讓重音落在小節的第一拍上。</li>
      <li>重複 1、2 微調；可換循環的小節，檢查歌曲後段也對得上。</li>
    </ol>
    <p className="beat-grid-note">每次調整都會立刻存入樂譜，其他畫面同步生效；整段調整可用「復原」一次還原。</p>
    <label className="beat-grid-meter">每小節拍數<select value={grid.beatsPerBar} onChange={e=>set({...heard,beatsPerBar:Number(e.target.value)})}>{BEAT_CHOICES.map(n=><option key={n} value={n}>{n}</option>)}</select></label>
    {error?<p role="alert">{error}</p>:null}
    <div className="metronome-bar" role="group" aria-label="節拍器播放列">
      <div className="metronome-row">
        <button type="button" className="metronome-play" aria-pressed={listening} onClick={toggle}>{listening?'停止':'播放循環'}</button>
        <button type="button" aria-label="上一段" disabled={loopBar<=0} onClick={()=>setLoopBar(b=>Math.max(0,b-loopBars))}>◀</button>
        <span className="metronome-loop">{`循環第 ${loopBar}–${loopBar+loopBars-1} 小節`}</span>
        <button type="button" aria-label="下一段" disabled={loopBar+loopBars>lastBar} onClick={()=>setLoopBar(b=>b+loopBars)}>▶</button>
        <label>循環長度<select aria-label="循環長度" value={loopBars} onChange={e=>setLoopBars(Number(e.target.value))}>{LOOP_CHOICES.map(n=><option key={n} value={n}>{n} 小節</option>)}</select></label>
      </div>
      {listening?<p className="metronome-now" aria-label="目前拍子"><span>第 {nowBar} 小節</span>{Array.from({length:heard.beatsPerBar},(_,i)=><span key={i} className={`metronome-light${i===nowBeat?' on':''}${i===0?' down':''}`}>{i+1}</span>)}</p>:null}
      <div className="metronome-adjust">
        <span className="metronome-label">速度</span>
        <input aria-label="速度（每分鐘拍數）" type="number" inputMode="decimal" min={20} max={300} step={0.01} value={text.bpm} onChange={e=>typed('bpm',e.target.value)}/>
        <div className="metronome-steps">{[-1,-.1,-.01].map(d=><button key={d} type="button" aria-label={`速度 −${-d}`} onClick={()=>nudge({bpm:d})}>{`−${-d}`}</button>)}</div>
        <div className="metronome-steps">{[.01,.1,1].map(d=><button key={d} type="button" aria-label={`速度 +${d}`} onClick={()=>nudge({bpm:d})}>{`+${d}`}</button>)}</div>
        <div className="metronome-extra"><button type="button" onClick={tap}>{taps.length?`敲拍（${taps.length}）`:'敲拍'}</button><small>每拍 {beatSeconds(heard).toFixed(3)} 秒</small></div>
      </div>
      <div className="metronome-adjust">
        <span className="metronome-label">第一拍</span>
        <input aria-label="第一拍（秒）" type="number" inputMode="decimal" min={0} step={0.001} value={text.anchor} onChange={e=>typed('anchor',e.target.value)}/>
        <div className="metronome-steps">{[.05,.01].map(d=><button key={d} type="button" aria-label={`第一拍提早 ${d} 秒`} onClick={()=>nudge({anchor:-d})}>{`−${d}`}</button>)}</div>
        <div className="metronome-steps">{[.01,.05].map(d=><button key={d} type="button" aria-label={`第一拍延後 ${d} 秒`} onClick={()=>nudge({anchor:d})}>{`+${d}`}</button>)}</div>
        <div className="metronome-extra"><button type="button" onClick={()=>set(nudgeGrid({...heard,anchor:playhead},{},duration))}>設為目前位置</button></div>
      </div>
    </div>
  </section>;
}
