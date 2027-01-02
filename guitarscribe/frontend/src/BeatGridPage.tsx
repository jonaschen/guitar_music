import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {SongScore} from './types';
import {beatGap, beatSeconds, buildGridBeats, gridShort, gridFromScore, gridSummary, gridText, applyConstantGrid, BAR_MARKS_VERSION, meterName, nudgeGrid, validateGrid, type ConstantGrid} from './constantBeatGrid';
import type {GridSuggestion} from './gridSuggestion';
import {BeatMarkTimeline} from './BeatMarkTimeline';
import {BarMarkTimeline,draftOf} from './BarMarkTimeline';
import {barPhaseSuggestion,shiftBeats} from './barPhase';
import {analysedTimes,type ChordTimes} from './barAlignment';
import {OddReport,useReportContext} from './OddReport';

const BEAT_CHOICES=[2,3,4,6],LOOP_CHOICES=[4,8,15,30];
const stamp=(t:number)=>`${Math.floor(t/60)}:${String(Math.floor(t%60)).padStart(2,'0')}`;
const sameGrid=(a:ConstantGrid,b:ConstantGrid)=>a.bpm===b.bpm&&a.beatsPerBar===b.beatsPerBar&&a.anchor===b.anchor;
const fmt=(v:number,d:number)=>String(+v.toFixed(d));
import {shortBars} from './barShift';
type Range={start:number;end:number;from:number};
type Props={score:SongScore;suggestion:GridSuggestion|null;chordTimes?:ChordTimes;playhead:number;playing:boolean;
  onPlay:(range:Range,beats:SongScore['beats'])=>void;onStop:()=>void;
  /** Every valid adjustment goes straight into the working score. */
  onChange:(grid:ConstantGrid)=>void;
  /** Bar lines laid out from marks: one change of its own. */
  onLayOut:(base:SongScore,next:SongScore)=>boolean;onUndo:()=>void;onClose:()=>void;
  /** Volumes shared with the chord score (0–1). */
  sourceVolume:number;clickVolume:number;onSourceVolume:(v:number)=>void;onClickVolume:(v:number)=>void;
  /** For the timeline's sound picture. */
  api:string;job:string|undefined};

/** Beat-grid page: tune tempo, then the first beat, against a looping metronome over the original. */
export function BeatGridPage({score,suggestion,chordTimes,playhead,playing,onPlay,onStop,onChange,onLayOut,onUndo,onClose,sourceVolume,clickVolume,onSourceVolume,onClickVolume,api,job}:Props){
  const duration=score.song.duration_seconds,saved=gridFromScore(score);
  const [grid,setGrid]=useState<ConstantGrid>(()=>saved??{bpm:score.analysis.bpm>0?+score.analysis.bpm.toFixed(2):120,beatsPerBar:Number(score.analysis.time_signature.split('/')[0])||4,anchor:0});
  const [text,setText]=useState({bpm:fmt(grid.bpm,2),anchor:fmt(grid.anchor,3)});
  // PO 2026-12-18: the loop is a time window; bars are not settled until the grid is.
  const [loopStart,setLoopStart]=useState(()=>Math.max(0,Math.min(Math.floor(playhead),Math.floor(duration-1)))),[loopLength,setLoopLength]=useState(8);
  const [listening,setListening]=useState(false);
  const markNow=useRef<()=>void>(()=>{}),registerMark=useCallback((mark:()=>void)=>{markNow.current=mark;},[]);
  const wasPlaying=useRef(false),playheadRef=useRef(playhead);playheadRef.current=playhead;
  useEffect(()=>{if(wasPlaying.current&&!playing)setListening(false);wasPlaying.current=playing;},[playing]);

  const draft:ConstantGrid={...grid,bpm:Number(text.bpm),anchor:Number(text.anchor)};
  const error=text.bpm.trim()&&text.anchor.trim()?validateGrid(draft,duration):'請填入速度與第一拍。';
  const heard=error?grid:draft;
  useReportContext(()=>({page:'grid',at:playheadRef.current,play:playing,hears:gridShort(heard)}));
  const window_={start:loopStart,end:Math.min(duration,loopStart+loopLength)};

  const set=(next:ConstantGrid)=>{setTrial(null);setGrid(next);setText({bpm:fmt(next.bpm,2),anchor:fmt(next.anchor,3)});onChange(next);};
  // Hearing a suggestion changes only what this page plays; 套用 is what saves it.
  const preview=(next:ConstantGrid)=>{setTrial(null);setGrid(next);setText({bpm:fmt(next.bpm,2),anchor:fmt(next.anchor,3)});setListening(true);};
  const typed=(field:'bpm'|'anchor',value:string)=>{
    const nextText={...text,[field]:value};setText(nextText);
    const next={...grid,bpm:Number(nextText.bpm),anchor:Number(nextText.anchor)};
    if(nextText.bpm.trim()&&nextText.anchor.trim()&&!validateGrid(next,duration)){setGrid(next);onChange(next);}
  };
  const short=!!saved&&(shortBars(score).length>0||score.provenance.tempo_map_version===BAR_MARKS_VERSION);
  const off=suggestion?.offRanges??[];
  const nudge=(delta:{bpm?:number;anchor?:number})=>set(nudgeGrid(heard,delta,duration));
  // PBI-10d: which beat is beat 1 is decided by ear; the chord changes only hint at it, and moves are whole beats.
  // Chords aligned to an earlier grid would only repeat that grid's beat 1, so their analysed times are used.
  const laidOut=score.provenance.tempo_map_version===BAR_MARKS_VERSION;
  // As long as nothing was changed here, the saved beats are heard: they may have short bars or a changing tempo.
  const untouched=!!saved&&!error&&heard.beatsPerBar===saved.beatsPerBar&&text.bpm===fmt(saved.bpm,2)&&text.anchor===fmt(saved.anchor,3);
  const phase=laidOut?null:barPhaseSuggestion(analysedTimes(score,chordTimes),heard);
  const [way,setWay]=useState<'beats'|'bars'>(()=>laidOut||draftOf(job)?'bars':'beats'),[trial,setTrial]=useState<SongScore['beats']|null>(null);
  const beats=useMemo(()=>trial??(untouched?score.beats:buildGridBeats(heard,duration)),[trial,untouched,score.beats,heard.bpm,heard.beatsPerBar,heard.anchor,duration]);
  const base=useMemo(()=>saved?score:suggestion?applyConstantGrid(score,suggestion.grid):null,[score,suggestion]);
  const tryBeats=(next:SongScore['beats']|null,around?:number)=>{
    setTrial(next);if(around!==undefined)setLoopStart(Math.max(0,Math.floor(around-loopLength/2)));
    if(next)setListening(true);
  };

  // While listening, any change restarts the loop from where the music is, with clicks from the new grid.
  const key=`${heard.bpm}|${heard.beatsPerBar}|${heard.anchor}|${window_.start}|${window_.end}|${clickVolume}|${beats.length}|${trial?trial.map(b=>b.time).join():''}`;
  useEffect(()=>{
    if(!listening)return;
    const timer=setTimeout(()=>{
      const at=playheadRef.current,from=at>=window_.start&&at<window_.end?at:window_.start;
      onPlay({...window_,from},beats);
    },120);
    return()=>clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[listening,key]);
  const toggle=()=>{setTrial(null);if(listening){setListening(false);onStop();}else setListening(true);};
  const now=beats.filter(b=>b.time<=playhead+1e-6).at(-1),nowBar=now?.measure??0,nowBeat=(now?.beat??1)-1;

  return <section className="beat-grid-page" aria-label="拍格設定">
    <header className="beat-grid-page-head">
      <h2>拍格</h2><OddReport/>
      <button type="button" className="primary-action" onClick={()=>{if(listening)onStop();onClose();}}>回到和弦譜</button>
    </header>
    <p role="status">{saved?gridText(score):'尚未設定拍格：先按「播放循環」聽，再調速度和第一拍。'}</p>
    {suggestion?<div className="beat-grid-control" role="group" aria-label="建議拍格">
      <p className="beat-grid-summary"><strong>建議拍格</strong> {gridSummary(suggestion.grid)}
        <button type="button" aria-pressed={listening&&sameGrid(heard,suggestion.grid)} onClick={()=>preview(suggestion.grid)}>試聽建議</button>
        {saved?<button type="button" aria-pressed={listening&&sameGrid(heard,saved)} onClick={()=>preview(saved)}>試聽我的拍格</button>:null}
        <button type="button" onClick={()=>set(suggestion.grid)}>套用建議</button></p>
      {saved?<p className="beat-grid-note">{`你的拍格和建議的拍子最多差 ${beatGap(saved,suggestion.grid,duration).toFixed(2)} 秒。試聽不會改動你的拍格。`}</p>:null}
      <p className="beat-grid-note">{`依分析到的拍點估計：${suggestion.beatsTotal} 個拍點有 ${suggestion.beatsOnGrid} 個對得上${suggestion.beatsBetween?`，另有 ${suggestion.beatsBetween} 個剛好在兩拍正中間`:''}。`}{off.length?`${off.map(([a,b])=>`${stamp(a)}–${stamp(b)}`).join('、')} 的拍點對不上，請特別聽${off.length>1?'這幾段':'這一段'}。`:''}{suggestion.firstBeatSure?'':'第 1 拍是哪一拍不確定，套用後可用「小節線延後一拍」調整。'}</p>
      <p className="beat-grid-note">{saved?'套用後可「復原」；再到和弦譜按「預覽：和弦對齊小節」，讓和弦跟上新的拍子。':'試聽不會存檔，請用耳朵確認後再套用。'}</p>
    </div>:null}
    <ol className="beat-grid-steps">
      <li>先調<strong>速度</strong>，讓拍子聲和音樂一樣快（不再越來越前或越後）。</li>
      <li>再調<strong>第一拍</strong>，讓重音落在小節的第一拍上。聽不出哪一拍是第一拍時，拍子聲對上鼓點就好，再回和弦譜用「左右拖拉」整首移拍。</li>
      <li>重複 1、2 微調；可把循環移到歌曲後段，檢查後面也對得上。</li>
    </ol>
    {phase&&(saved||listening)?<p className="beat-grid-note beat-phase-hint" role="note" aria-label="小節對齊建議">{phase.best===0
      ?`目前排法和換和弦位置一致：換和弦最常落在第 1 拍（${phase.counts[0]}/${phase.total} 次）。`
      :<>換和弦最常落在目前的第 {phase.best+1} 拍（{phase.counts[phase.best]}/{phase.total} 次，第 1 拍 {phase.counts[0]} 次）{phase.clear?'':'，差距不大'}。和弦時間也是估計，請到鼓聲清楚的段落聽重音再決定。
        <button type="button" onClick={()=>set(shiftBeats(heard,phase.best,duration))}>{`試聽：把第 ${phase.best+1} 拍當第 1 拍`}</button></>}</p>:null}
    {short?<p className="beat-grid-note" role="note" aria-label="拍數較少的小節">這首歌的小節線是依標線排的，或有移拍留下的短小節。改這裡的速度、第一拍或每小節拍數，會把整首變回同一個速度、每小節一樣長。</p>:null}
    <p className="beat-grid-note">每次調整都會立刻存入樂譜，其他畫面同步生效；整段調整可用「復原」一次還原。</p>
    <label className="beat-grid-meter">每小節拍數<select value={grid.beatsPerBar} onChange={e=>set({...heard,beatsPerBar:Number(e.target.value)})}>{BEAT_CHOICES.map(n=><option key={n} value={n}>{n===6?`6（${meterName(6)}）`:n}</option>)}</select></label>
    {error?<p role="alert">{error}</p>:null}
    <div className="beat-grid-ways" role="group" aria-label="標記方式"><button type="button" aria-pressed={way==='beats'} onClick={()=>{setTrial(null);setWay('beats');}}>標拍點（整首同速）</button><button type="button" aria-pressed={way==='bars'} onClick={()=>setWay('bars')}>標小節線（速度會變）</button></div>
    {way==='bars'?<BarMarkTimeline key={base?'grid':'none'} api={api} job={job} base={base} duration={duration} window={window_} playhead={playhead} trying={listening&&!!trial} onTrial={tryBeats} onShow={t=>setLoopStart(Math.max(0,Math.floor(t-loopLength/2)))} onMarkNow={registerMark} onUndo={onUndo} onChords={saved?onLayOut:null}
      onApply={(from,next)=>{if(!onLayOut(saved?from:score,next))return false;const g=gridFromScore(next)!;setTrial(null);setGrid(g);setText({bpm:fmt(g.bpm,2),anchor:fmt(g.anchor,3)});return true;}}/>:null}
    {way==='beats'?<BeatMarkTimeline api={api} job={job} duration={duration} window={window_} grid={heard} playhead={playhead} onApply={set} onMarkNow={registerMark}/>:null}
    <div className="metronome-bar" role="group" aria-label="節拍器播放列">
      <div className="metronome-row">
        <button type="button" className="metronome-play" aria-pressed={listening} onClick={toggle}>{listening?'停止':'播放循環'}</button>
        <button type="button" className="beat-mark-now" onClick={()=>markNow.current()}>{way==='bars'?'標小節線':'標記拍點'}</button>
        <button type="button" aria-label="上一段" disabled={loopStart<=0} onClick={()=>setLoopStart(t=>Math.max(0,t-loopLength))}>◀</button>
        <span className="metronome-loop">{`循環 ${stamp(window_.start)}–${stamp(window_.end)}`}</span>
        <button type="button" aria-label="下一段" disabled={loopStart+loopLength>=duration} onClick={()=>setLoopStart(t=>t+loopLength)}>▶</button>
        <label>循環長度<select aria-label="循環長度" value={loopLength} onChange={e=>setLoopLength(Number(e.target.value))}>{LOOP_CHOICES.map(n=><option key={n} value={n}>{n} 秒</option>)}</select></label>
      </div>
      <div className="metronome-row metronome-volume">
        <label>原曲音量<input aria-label="原曲音量" type="range" min={0} max={1} step={0.05} value={sourceVolume} onChange={e=>onSourceVolume(Number(e.target.value))}/></label>
        <label>節拍器音量<input aria-label="節拍器音量" type="range" min={0} max={1} step={0.05} value={clickVolume} onChange={e=>onClickVolume(Number(e.target.value))}/></label>
      </div>
      {listening&&nowBar>=0?<p className="metronome-now" aria-label="目前拍子"><span>第 {nowBar} 小節</span>{Array.from({length:heard.beatsPerBar},(_,i)=><span key={i} className={`metronome-light${i===nowBeat?' on':''}${i===0?' down':''}`}>{i+1}</span>)}</p>:null}
      <div className="metronome-adjust">
        <span className="metronome-label">速度</span>
        <input aria-label="速度（每分鐘拍數）" type="number" inputMode="decimal" min={20} max={300} step={0.01} value={text.bpm} onChange={e=>typed('bpm',e.target.value)}/>
        <div className="metronome-steps">{[-1,-.1,-.01].map(d=><button key={d} type="button" aria-label={`速度 −${-d}`} onClick={()=>nudge({bpm:d})}>{`−${-d}`}</button>)}</div>
        <div className="metronome-steps">{[.01,.1,1].map(d=><button key={d} type="button" aria-label={`速度 +${d}`} onClick={()=>nudge({bpm:d})}>{`+${d}`}</button>)}</div>
        <div className="metronome-extra"><small>每拍 {beatSeconds(heard).toFixed(3)} 秒</small></div>
      </div>
      <div className="metronome-adjust">
        <span className="metronome-label">第一拍</span>
        <input aria-label="第一拍（秒）" type="number" inputMode="decimal" min={0} step={0.001} value={text.anchor} onChange={e=>typed('anchor',e.target.value)}/>
        <div className="metronome-steps">{[.05,.01].map(d=><button key={d} type="button" aria-label={`第一拍提早 ${d} 秒`} onClick={()=>nudge({anchor:-d})}>{`−${d}`}</button>)}</div>
        <div className="metronome-steps">{[.01,.05].map(d=><button key={d} type="button" aria-label={`第一拍延後 ${d} 秒`} onClick={()=>nudge({anchor:d})}>{`+${d}`}</button>)}</div>
        <div className="metronome-extra"><button type="button" onClick={()=>set(nudgeGrid({...heard,anchor:playhead},{},duration))}>設為目前位置</button>
          <button type="button" onClick={()=>set(shiftBeats(heard,-1,duration))}>小節線提早一拍</button><button type="button" onClick={()=>set(shiftBeats(heard,1,duration))}>小節線延後一拍</button></div>
      </div>
    </div>
  </section>;
}
