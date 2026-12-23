import {useEffect, useRef, useState, type ReactNode} from 'react';
import {useSongNotes} from './SongNotes';
import {barBeatCount} from './barLyrics';
import {SPEEDS} from './playbackSpeed';
import {AroundButton,BarlineHint,isComposing} from './BarLyric';
import {barNoteFor, setBarNote} from './barNotes';
import {beatsLabel, normalizeJianpu, parseJianpuBar, type JianpuNote} from './jianpu';
import {alignLyric, syllables} from './jianpuLyrics';
import {pitchesOf, tapsToSlots, writeRhythm} from './jianpuRhythm';
import type {NotePosition} from './songNoteTimeline';

const KEYS:[string,string][]=[['-','延長一拍'],['_','半拍'],['.','附點'],["'",'高八度'],[',','低八度'],['#','升'],['b','降'],['0','休止'],['(','三連音開始'],[')','三連音結束']];
const ATTACH=new Set(['_','.',"'",',',')']);

function Note({note,total,mark,lyric}:{note:JianpuNote;total:number;mark:boolean;lyric?:string|null}){
  // Underlines follow the written length: a triplet's 1_ still has one line.
  const written=note.tuplet?note.beats*1.5:note.beats,dots=Math.abs(note.octave),under=written<1-1e-9?(written<=.375?2:1):0;
  return <span className="jianpu-note" data-beats={String(+note.beats.toFixed(4))} style={{flex:`0 0 ${note.beats/total*100}%`}}>
    <span className="jianpu-dots" aria-hidden>{mark?<span className="jianpu-tuplet">3</span>:null}{note.octave>0?'•'.repeat(dots):'\u00a0'}</span>
    <span className="jianpu-line"><span className={`jianpu-digit jianpu-under-${under}`}>{note.accidental==='b'?'♭':note.accidental}{note.degree}{note.beats%1&&note.beats>1?'.':''}</span>
    {note.beats>=2?<span className="jianpu-dash">{' –'.repeat(Math.floor(note.beats)-1)}</span>:null}</span>
    <span className="jianpu-dots" aria-hidden>{note.octave<0?'•'.repeat(dots):'\u00a0'}</span>
    {lyric!==undefined?<span className="jianpu-lyric">{lyric??'\u00a0'}</span>:null}
  </span>;
}

/** What the sheet offers a bar's melody editor: the recording of this bar, and the way to the next bar. */
export type MelodyFlow={next:number|null;/** Set when another bar hands over to this one. */openNonce:number;advance:(bar:number)=>void;onOpenChange:(open:boolean)=>void;
  playing:boolean;preparing:boolean;playhead:number;readTime:()=>number;stop:()=>void;/** Hear the notes as typed, before saving. */playNotes?:(notes:JianpuNote[])=>void;tuneControls?:ReactNode;speed:number;onSpeed:(speed:number)=>void;
  /** Hear the original for this bar only. */replay?:()=>void;/** With two beats either side and a tick on this bar's barlines. */around?:()=>void;/** The bar before as a lead-in, then this bar. */leadIn?:()=>void};

function MelodyEditor({bar,label,saved,lyric,beats,beatTimes,flow,onSave,onClose}:{bar:NotePosition;label:string;saved:string;lyric:string;beats:number;beatTimes:number[];flow:MelodyFlow;onSave:(text:string)=>void;onClose:()=>void}){
  const [draft,setDraft]=useState(saved),[tapping,setTapping]=useState(false),[taps,setTaps]=useState<number[]>([]),[fine,setFine]=useState(false),[nudge,setNudge]=useState(0),[count,setCount]=useState(0);
  const input=useRef<HTMLInputElement>(null),pad=useRef<HTMLButtonElement>(null),heard=useRef<number[]>([]),started=useRef(false);
  useEffect(()=>{flow.onOpenChange(true);return()=>flow.onOpenChange(false);},[]);
  const clean=(text:string)=>normalizeJianpu(text).trim(),parsed=parseJianpuBar(draft,beats),pitches=pitchesOf(draft);
  // Rhythm from the player's taps; the pitches stay exactly as typed.
  const slotsOf=(list:number[],short:boolean,moved:number)=>tapsToSlots(list,beatTimes,bar.end,short?.25:.5).slots.map(s=>s+moved);
  const slots=slotsOf(taps,fine,nudge),fits=(list:number[])=>list.length>0&&list[0]>=0&&list[list.length-1]<beats;
  const written=(list:number[])=>pitches&&fits(list)&&pitches.length===list.length?writeRhythm(pitches,list,beats):null;
  const change=(list:number[],short:boolean,moved:number)=>{setTaps(list);setFine(short);setNudge(moved);const text=written(slotsOf(list,short,moved));if(text!==null)setDraft(text);};
  const rhythm=written(slots);
  const finish=()=>{setTapping(false);started.current=false;change(heard.current,fine,0);};
  const latest=useRef(finish);latest.current=finish;
  useEffect(()=>{
    if(!tapping)return;
    if(flow.playing){started.current=true;return;}
    if(started.current){latest.current();input.current?.focus({preventScroll:true});return;}
    if(flow.preparing)return;
    const timer=window.setTimeout(()=>setTapping(false),1000); // Playback never started; the page shows why.
    return()=>window.clearTimeout(timer);
  },[tapping,flow.playing,flow.preparing]);
  useEffect(()=>{if(tapping)pad.current?.focus({preventScroll:true});},[tapping]);
  const [hint,setHint]=useState(false);
  const begin=()=>{heard.current=[];started.current=false;setCount(0);setTaps([]);setNudge(0);setTapping(true);flow.leadIn?.();};
  const tap=()=>{if(!flow.playing)return;heard.current=[...heard.current,flow.readTime()];setCount(heard.current.length);};
  const done=(goOn:boolean)=>{if(parsed.error||tapping)return;if(clean(draft)!==saved)onSave(clean(draft));onClose();if(goOn&&flow.next!==null)flow.advance(flow.next);};
  const cancel=()=>{if(tapping)flow.stop();onClose();};
  const add=(key:string)=>setDraft(text=>{const t=text.trimEnd();return ATTACH.has(key)&&t?t+key:(t?t+' ':'')+key;});
  const inBar=flow.playing&&flow.playhead>=bar.start&&flow.playhead<bar.end,now=inBar?beatTimes.filter(t=>t<=flow.playhead+1e-6).length-1:-1;
  const total=Math.max(beats,parsed.total),sung=syllables(lyric).length;
  const lengths=slots.map((s,i)=>beatsLabel((slots[i+1]??beats)-s)).join('、');
  return <div className="bar-melody-editor" onKeyDown={e=>{if(e.key==='Escape'&&!isComposing(e)){e.preventDefault();cancel();}}}>
    <input ref={input} aria-label={`${label} 簡譜`} autoFocus value={draft} maxLength={500} inputMode="text" autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint={flow.next===null?'done':'next'}
      placeholder="例：5 6 1' -" onChange={e=>setDraft(normalizeJianpu(e.target.value))}
      onKeyDown={e=>{if(e.key!=='Enter'||isComposing(e))return;e.preventDefault();if(e.shiftKey)flow.replay?.();else done(true);}}/>
    <div className="beat-ruler" aria-hidden="true">{beatTimes.map((t,i)=><span key={t} className={i===now?'beat-now':''} style={{flex:`0 0 ${100/total}%`}}>{i+1}</span>)}</div>
    {parsed.notes.length?<div className="bar-melody-preview" aria-hidden="true">{parsed.notes.map((n,i)=><Note key={i} note={n} total={total} mark={false}/>)}</div>:null}
    {parsed.error?<p role="alert">{parsed.error}</p>:<p aria-label={`${label} 拍數`}>已填 {beatsLabel(parsed.total)}／{beats} 拍</p>}
    {tapping?<>
      <p>{!flow.playing?'準備聲音…':!inBar?'預備，先跟著數拍子…':`已點 ${count} 下`}</p>
      <button ref={pad} type="button" className="tap-pad" aria-label="每唱一個音點一下" data-now={flow.playing?flow.playhead:-1} onPointerDown={e=>{e.preventDefault();tap();}}
        onKeyDown={e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();if(!e.repeat)tap();}}}>每唱一個音<br/>點一下</button>
      <button type="button" onClick={flow.stop}>停止</button>
    </>:<>
      <div className="bar-lyric-actions">
        <button type="button" aria-label={`重聽 ${label}`} title="重聽這小節的原曲（Shift＋Enter）" disabled={!flow.replay} onMouseDown={e=>e.preventDefault()} onClick={flow.replay}>▶ 重聽</button>
        <AroundButton label={label} play={flow.around} onUse={()=>setHint(true)}/>
        <button type="button" disabled={!flow.leadIn} title="從前一小節開始播，每唱一個音點一下，換算成拍長" onClick={begin}>拍節奏</button>
        <label title="太快跟不上時放慢，音高不變">速度 <select aria-label="重聽與拍節奏的速度" value={flow.speed} onChange={e=>flow.onSpeed(Number(e.target.value))}>{SPEEDS.map(n=><option key={n} value={n}>{Math.round(n*100)}%</option>)}</select></label>
      </div>
      {hint?<BarlineHint melody/>:null}
      {flow.playNotes?<div className="bar-lyric-actions">
        <button type="button" aria-label={`試聽 ${label} 簡譜`} title="聽目前寫的簡譜，還沒存也可以" disabled={!!parsed.error||!pitches?.length} onMouseDown={e=>e.preventDefault()} onClick={()=>flow.playNotes?.(parsed.notes)}>♪ 試聽簡譜</button>
        {flow.tuneControls}
      </div>:null}
      {taps.length||count?<div className="tap-result">
        <p role="status" aria-label="拍節奏結果">{!slots.length?'這小節裡沒有拍到音，再試一次。':rhythm!==null&&rhythm===clean(draft)?`已填好 ${slots.length} 個音的拍長（${lengths} 拍），重聽一次，對照上面的拍子。`
          :`拍到 ${slots.length} 個音（${lengths} 拍）${rhythm!==null?'，和目前寫的拍長不同。':pitches===null?'，但有看不懂的音高。':!pitches.length?`，還沒填音高。填好 ${slots.length} 個音高就能套用。`:`，但填了 ${pitches.length} 個音高。改成一樣多，或再拍一次。`}`}</p>
        {rhythm!==null&&rhythm!==clean(draft)?<button type="button" onClick={()=>setDraft(rhythm)}>套用節奏</button>:null}
        {slots.length?<div className="bar-lyric-actions">
          <button type="button" aria-label="整體提早半拍" disabled={!fits(slots.map(s=>s-.5))} onClick={()=>change(taps,fine,nudge-.5)}>← ½ 拍</button>
          <button type="button" aria-label="整體延後半拍" disabled={!fits(slots.map(s=>s+.5))} onClick={()=>change(taps,fine,nudge+.5)}>½ 拍 →</button>
          <label><input type="checkbox" checked={fine} onChange={e=>change(taps,e.target.checked,nudge)}/>有 ¼ 拍的短音</label>
        </div>:null}
      </div>:null}
      <details className="length-guide"><summary>拍長怎麼判斷？</summary>
        <p>先只打音高（例：5 6 1），再按「拍節奏」。也可以邊聽邊數 1 2 3 4：</p>
        <ul><li>一個數字唱一個音：1 拍，寫 5</li><li>一個數字唱兩個音：各半拍，寫 5_ 6_</li><li>一個數字平均唱三個音：三連音，寫 (5_ 6_ 7_)</li>
          <li>拖到下一個數字還沒換音：加 -，寫 5 -</li><li>拖過下一個數字，過一半才換音：1½ 拍加半拍，寫 5. 6_</li><li>沒有唱的地方：寫 0</li></ul>
        <p>「拍節奏」認得半拍和 ¼ 拍，三連音請自己加括號。</p>
      </details>
      {sung?<p>這小節歌詞有 {sung} 個字，通常一字一個音。</p>:null}
      <div className="bar-melody-keys">{KEYS.map(([key,name])=><button key={key} type="button" aria-label={`加入 ${key}（${name}）`} onMouseDown={e=>e.preventDefault()} onClick={()=>add(key)}>{key}</button>)}</div>
      <div className="bar-melody-actions"><button type="button" disabled={!!parsed.error} onClick={()=>done(false)}>完成</button>
        {flow.next!==null?<button type="button" aria-label="存好簡譜，到下一小節" disabled={!!parsed.error} onClick={()=>done(true)}>下一節 →</button>:null}
        <button type="button" onClick={cancel}>取消</button></div>
    </>}
  </div>;
}

/** Jianpu for one bar: Enter keeps and goes on, 完成 keeps (only when it fits), Esc or 取消 leaves it as it was, empty removes. */
export function BarMelody({bar,label,onEdit,flow}:{bar:NotePosition;label:string;onEdit?:()=>void;flow:MelodyFlow}){
  const notes=useSongNotes(),[open,setOpen]=useState(false);
  useEffect(()=>{if(flow.openNonce)setOpen(true);},[flow.openNonce]);
  if(!notes||!notes.changeScore||typeof bar.number!=='number')return null;
  const number=bar.number,changeScore=notes.changeScore;
  const line=barNoteFor(notes.score,number),saved=line?.notation??'',beats=barBeatCount(notes.score,bar)||4;
  const start=()=>{onEdit?.();setOpen(true);};
  if(open)return <MelodyEditor bar={bar} label={label} saved={saved} lyric={line?.lyric??''} beats={beats} flow={flow}
    beatTimes={notes.score.beats.filter(b=>b.time>=bar.start-1e-6&&b.time<bar.end-1e-6).map(b=>b.time)}
    onSave={text=>changeScore(setBarNote(notes.score,number,'notation',text))} onClose={()=>setOpen(false)}/>;
  if(!saved)return <button type="button" className="bar-melody bar-melody-empty" aria-label={`填寫 ${label} 簡譜`} onClick={start}>＋簡譜</button>;
  const shown=parseJianpuBar(saved,beats),total=Math.max(beats,shown.total);
  // PBI-08c: the bar's lyric sits under its notes, one syllable per sung note.
  const lyric=line?.lyric?.trim()&&!shown.error?alignLyric(line.lyric,shown.notes):null;
  let run=0;const marks=shown.notes.map(n=>{run=n.tuplet?run+1:0;return !!n.tuplet&&run%3===2;});
  return <>
    <button type="button" className="bar-melody" aria-label={`編輯 ${label} 簡譜：${saved}`} onClick={start}>
      {shown.error?<span className="jianpu-raw">{saved}</span>:shown.notes.map((n,i)=><Note key={i} note={n} total={total} mark={marks[i]} lyric={lyric?lyric.syllables[i]:undefined}/>)}
    </button>
    {lyric&&(lyric.extra||lyric.missing)?<p className="bar-lyric-fit" role="note" aria-label={`${label} 歌詞對齊`}>{lyric.extra?`歌詞比音符多 ${lyric.extra} 字：一字一音，拖長音在歌詞打 -`:`還有 ${lyric.missing} 個音沒有歌詞；拖長音可在歌詞打 -`}</p>:null}
  </>;
}
