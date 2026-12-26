import {useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode} from 'react';
import {useSongNotes} from './SongNotes';
import {barBeatCount} from './barLyrics';
import {SPEEDS} from './playbackSpeed';
import {LengthGuide} from './LengthGuide';
import {AroundButton,BarlineHint,isComposing} from './BarLyric';
import {barNoteFor, setBarNote} from './barNotes';
import {beatsLabel, normalizeJianpu, parseJianpuBar, type JianpuNote} from './jianpu';
import {PHRASE_BARS, joinBars, parsePhrase} from './jianpuPhrase';
import {beatTimesOf} from './jianpuTune';
import {alignLyric, syllables} from './jianpuLyrics';
import {pitchesOf, tapsToSlots, writeRhythm} from './jianpuRhythm';
import type {NotePosition} from './songNoteTimeline';

const KEYS:[string,string][]=[['-','延長一拍'],['_','半拍'],['.','附點'],["'",'高八度'],[',','低八度'],['#','升'],['b','降'],['0','休止'],['(','三連音開始'],[')','三連音結束']];
const ATTACH=new Set(['_','.',"'",',',')']);

/** What a triplet's last note is held on for: a dash for each beat, then a shorter one with its own underline. */
function Tail({beats}:{beats:number}){
  const whole=Math.floor(beats+1e-9),part=beats-whole;
  return <span className="jianpu-dash">{' –'.repeat(whole)}{part>1e-9?<> <span className={`jianpu-under-${part<=.375?2:1}`}>–{part===.75||part===.375?'.':''}</span></>:null}</span>;
}

function Note({note,total,mark,lyric}:{note:JianpuNote;total:number;mark:boolean;lyric?:string|null}){
  // Underlines follow the written length: a triplet's 1_ still has one line, also when it is held on.
  const written=note.tuplet?(note.beats-(note.tail??0))*1.5:note.beats,dots=Math.abs(note.octave),under=written<1-1e-9?(written<=.375?2:1):0;
  return <span className="jianpu-note" data-beats={String(+note.beats.toFixed(4))} style={{flex:`0 0 ${note.beats/total*100}%`}}>
    <span className="jianpu-dots" aria-hidden>{mark?<span className="jianpu-tuplet">3</span>:null}{note.octave>0?'•'.repeat(dots):'\u00a0'}</span>
    <span className="jianpu-line"><span className={`jianpu-digit jianpu-under-${under}`}>{note.accidental==='b'?'♭':note.accidental}{note.held?'–':note.degree}{!note.tail&&note.beats%1&&note.beats>1?'.':''}</span>
    {note.tail?<Tail beats={note.tail}/>:note.beats>=2?<span className="jianpu-dash">{' –'.repeat(Math.floor(note.beats)-1)}</span>:null}</span>
    <span className="jianpu-dots" aria-hidden>{note.octave<0?'•'.repeat(dots):'\u00a0'}</span>
    {lyric!==undefined?<span className="jianpu-lyric">{lyric??'\u00a0'}</span>:null}
  </span>;
}

/** What the sheet offers a bar's melody editor. `count` is how many bars from this one are written together (PBI-13e). */
export type MelodyFlow={/** This bar and the ones after it that can be written with it. */bars:{number:number;label:string;position:NotePosition}[];
  /** Bars written together last time. */size:number;onSize:(count:number)=>void;/** Being written in another bar's phrase. */covered:boolean;onCover:(count:number)=>void;
  nextAfter:(count:number)=>number|null;/** Set when another bar hands over to this one. */openNonce:number;advance:(bar:number)=>void;onOpenChange:(open:boolean)=>void;
  playing:boolean;preparing:boolean;playhead:number;readTime:()=>number;stop:()=>void;/** Hear the notes as typed, before saving. */playNotes?:(notes:JianpuNote[][])=>void;tuneControls?:ReactNode;speed:number;onSpeed:(speed:number)=>void;
  /** Hear the original for these bars only. */replay?:(count:number)=>void;/** With two beats either side and a tick on the barlines. */around?:(count:number)=>void;/** The bar before as a lead-in, then these bars. */leadIn?:(count:number)=>void};
type EditedBar={number:number;label:string;saved:string;lyric:string;beats:number;beatTimes:number[];start:number;end:number};

function MelodyEditor({all,flow,onSave,onClose}:{all:EditedBar[];flow:MelodyFlow;onSave:(changes:{bar:number;text:string}[])=>void;onClose:()=>void}){
  // The text each bar had when the editor opened, and what was typed since: bars left out of the phrase keep their draft.
  const opened=useRef(new Map(all.map(b=>[b.number,b.saved]))),typed=useRef(new Map<number,string>());
  const [span,setSpan]=useState(Math.min(flow.size,all.length)),group=all.slice(0,Math.max(1,Math.min(span,all.length))),many=group.length>1;
  const first=group[0],last=group[group.length-1],label=many?`${first.label}–${last.number}`:first.label,start=first.start,end=last.end;
  const beatTimes=group.flatMap(b=>b.beatTimes),beats=group.reduce((sum,b)=>sum+b.beats,0),next=flow.nextAfter(group.length);
  const textOf=(count:number)=>{const texts=all.slice(0,count).map(b=>typed.current.get(b.number)??opened.current.get(b.number)??'');return count>1?joinBars(texts):texts[0];};
  const [draft,setDraft]=useState(()=>textOf(group.length)),[tapping,setTapping]=useState(false),[taps,setTaps]=useState<number[]>([]),[fine,setFine]=useState(false),[nudge,setNudge]=useState(0),[count,setCount]=useState(0);
  const input=useRef<HTMLInputElement&HTMLTextAreaElement>(null),pad=useRef<HTMLButtonElement>(null),heard=useRef<number[]>([]),started=useRef(false);
  useEffect(()=>{flow.onOpenChange(true);return()=>flow.onOpenChange(false);},[]);
  useEffect(()=>{flow.onCover(group.length);return()=>flow.onCover(0);},[group.length]);
  const clean=(text:string)=>normalizeJianpu(text).trim(),phrase=parsePhrase(draft,group.map(b=>b.beats)),
    // A bar beside this one that was already wrong (say, after a new beat grid) is pointed out, but blocks nothing until it is changed.
    wrong=!!phrase.error||phrase.bars.some((b,i)=>b.error&&!(many&&phrase.texts[i]===opened.current.get(group[i].number))),pitches=pitchesOf(draft);
  // Rhythm from the player's taps; the pitches stay exactly as typed.
  const slotsOf=(list:number[],short:boolean,moved:number)=>tapsToSlots(list,beatTimes,end,short?.25:.5).slots.map(s=>s+moved);
  const slots=slotsOf(taps,fine,nudge),fits=(list:number[])=>list.length>0&&list[0]>=0&&list[list.length-1]<beats;
  const inBars=(text:string)=>{if(!many)return text;const p=parsePhrase(text,group.map(b=>b.beats));return p.error?null:joinBars(p.texts);};
  const written=(list:number[])=>pitches&&fits(list)&&pitches.length===list.length?inBars(writeRhythm(pitches,list,beats)):null;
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
  const begin=()=>{heard.current=[];started.current=false;setCount(0);setTaps([]);setNudge(0);setTapping(true);flow.leadIn?.(group.length);};
  const tap=()=>{if(!flow.playing)return;heard.current=[...heard.current,flow.readTime()];setCount(heard.current.length);};
  const keepDraft=()=>group.forEach((b,i)=>typed.current.set(b.number,phrase.texts[i]));
  const resize=(count:number)=>{if(wrong||tapping)return;keepDraft();flow.stop();setTaps([]);setCount(0);setSpan(count);setDraft(textOf(count));flow.onSize(count);};
  const done=(goOn:boolean)=>{if(wrong||tapping)return;keepDraft();
    const changes=[...typed.current].filter(([bar,text])=>text!==opened.current.get(bar)).map(([bar,text])=>({bar,text}));
    if(changes.length)onSave(changes);onClose();if(goOn&&next!==null)flow.advance(next);};
  const cancel=()=>{if(tapping)flow.stop();onClose();};
  const add=(key:string)=>setDraft(text=>{const t=text.trimEnd();return ATTACH.has(key)&&t?t+key:(t?t+' ':'')+key;});
  const inside=(from:number,to:number)=>flow.playing&&flow.playhead>=from&&flow.playhead<to,inBar=inside(start,end);
  const sung=group.reduce((sum,b)=>sum+syllables(b.lyric).length,0);
  const lengths=slots.map((s,i)=>beatsLabel((slots[i+1]??beats)-s)).join('、');
  const field={'aria-label':`${label} 簡譜`,autoFocus:true,value:draft,maxLength:500*group.length,autoCapitalize:'off',autoCorrect:'off',spellCheck:false,enterKeyHint:next===null?'done':'next',
    placeholder:many?"例：5 6 1' - | 2 3 5 -（不打 | 會依拍數分小節）":"例：5 6 1' -",onChange:(e:ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>setDraft(normalizeJianpu(e.target.value)),
    onKeyDown:(e:KeyboardEvent)=>{if(e.key!=='Enter'||isComposing(e))return;e.preventDefault();if(e.shiftKey)flow.replay?.(group.length);else done(true);}} as const;
  return <div className="bar-melody-editor" onKeyDown={e=>{if(e.key==='Escape'&&!isComposing(e)){e.preventDefault();cancel();}}}>
    {many?<textarea {...field} ref={input} rows={2}/>:<input {...field} ref={input} inputMode="text"/>}
    {phrase.error?<p role="alert">{phrase.error}</p>:null}
    {group.map((b,i)=>{const written=phrase.bars[i],total=Math.max(b.beats,written.total),now=inside(b.start,b.end)?b.beatTimes.filter(t=>t<=flow.playhead+1e-6).length-1:-1;
      const rows=<>
        <div className="beat-ruler" aria-hidden="true">{b.beatTimes.map((t,k)=><span key={t} className={k===now?'beat-now':''} style={{flex:`0 0 ${100/total}%`}}>{k+1}</span>)}</div>
        {written.notes.length?<div className="bar-melody-preview" aria-hidden="true">{written.notes.map((n,k)=><Note key={k} note={n} total={total} mark={false}/>)}</div>:null}
        {phrase.error?null:written.error?<p role="alert">{many?`${b.label}：`:''}{written.error}</p>:many?null:<p aria-label={`${b.label} 拍數`}>已填 {beatsLabel(written.total)}／{b.beats} 拍</p>}
      </>;
      return many?<div key={b.number} className="phrase-bar"><p><b>{b.label}</b>　{beatsLabel(written.total)}／{b.beats} 拍{b.lyric?`　${b.lyric}`:''}</p>{rows}</div>:<div key={b.number}>{rows}</div>;})}
    {tapping?<>
      <p>{!flow.playing?'準備聲音…':!inBar?'預備，先跟著數拍子…':`已點 ${count} 下`}</p>
      <button ref={pad} type="button" className="tap-pad" aria-label="每唱一個音點一下" data-now={flow.playing?flow.playhead:-1} onPointerDown={e=>{e.preventDefault();tap();}}
        onKeyDown={e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();if(!e.repeat)tap();}}}>每唱一個音<br/>點一下</button>
      <button type="button" onClick={flow.stop}>停止</button>
    </>:<>
      {all.length>1?<div className="bar-lyric-actions">{many?<label title={wrong?'先把標示的小節改好，才能換小節數':'一起聽、一起填的小節數'}>一句 <select aria-label="一句幾小節" value={group.length} disabled={wrong} onChange={e=>resize(Number(e.target.value))}>{all.map((_,i)=><option key={i} value={i+1}>{i+1} 小節</option>)}</select></label>
        :<button type="button" disabled={wrong} title="一起聽、一起填，音可以拖過小節線" onClick={()=>resize(all.length)}>整句一起編（{all.length} 小節）</button>}</div>:null}
      <div className="bar-lyric-actions">
        <button type="button" aria-label={`重聽 ${label}`} title={`重聽這${many?'一句':'小節'}的原曲（Shift＋Enter）`} disabled={!flow.replay} onMouseDown={e=>e.preventDefault()} onClick={()=>flow.replay?.(group.length)}>▶ 重聽</button>
        <AroundButton label={label} play={flow.around?()=>flow.around?.(group.length):undefined} onUse={()=>setHint(true)}/>
        <button type="button" disabled={!flow.leadIn} title="從前一小節開始播，每唱一個音點一下，換算成拍長" onClick={begin}>拍節奏</button>
        <label title="太快跟不上時放慢，音高不變">速度 <select aria-label="重聽與拍節奏的速度" value={flow.speed} onChange={e=>flow.onSpeed(Number(e.target.value))}>{SPEEDS.map(n=><option key={n} value={n}>{Math.round(n*100)}%</option>)}</select></label>
      </div>
      {hint?<BarlineHint melody phrase={many}/>:null}
      {flow.playNotes?<div className="bar-lyric-actions">
        <button type="button" aria-label={`試聽 ${label} 簡譜`} title="聽目前寫的簡譜，還沒存也可以" disabled={wrong||!phrase.bars.some(b=>b.notes.some(n=>n.degree||n.held))} onMouseDown={e=>e.preventDefault()} onClick={()=>flow.playNotes?.(phrase.bars.map(b=>b.notes))}>♪ 試聽簡譜</button>
        {flow.tuneControls}
      </div>:null}
      {taps.length||count?<div className="tap-result">
        <p role="status" aria-label="拍節奏結果">{!slots.length?`這${many?'一句':'小節'}裡沒有拍到音，再試一次。`:rhythm!==null&&rhythm===clean(draft)?`已填好 ${slots.length} 個音的拍長（${lengths} 拍），重聽一次，對照上面的拍子。`
          :`拍到 ${slots.length} 個音（${lengths} 拍）${rhythm!==null?'，和目前寫的拍長不同。':pitches===null?'，但有看不懂的音高。':!pitches.length?`，還沒填音高。填好 ${slots.length} 個音高就能套用。`:`，但填了 ${pitches.length} 個音高。改成一樣多，或再拍一次。`}`}</p>
        {rhythm!==null&&rhythm!==clean(draft)?<button type="button" onClick={()=>setDraft(rhythm)}>套用節奏</button>:null}
        {slots.length?<div className="bar-lyric-actions">
          <button type="button" aria-label="整體提早半拍" disabled={!fits(slots.map(s=>s-.5))} onClick={()=>change(taps,fine,nudge-.5)}>← ½ 拍</button>
          <button type="button" aria-label="整體延後半拍" disabled={!fits(slots.map(s=>s+.5))} onClick={()=>change(taps,fine,nudge+.5)}>½ 拍 →</button>
          <label><input type="checkbox" checked={fine} onChange={e=>change(taps,e.target.checked,nudge)}/>有 ¼ 拍的短音</label>
        </div>:null}
      </div>:null}
      <LengthGuide/>
      {sung?<p>這{many?'一句':'小節'}歌詞有 {sung} 個字，通常一字一個音。</p>:null}
      <div className="bar-melody-keys">{(many?[...KEYS,['|','小節線'] as [string,string]]:KEYS).map(([key,name])=><button key={key} type="button" aria-label={`加入 ${key}（${name}）`} onMouseDown={e=>e.preventDefault()} onClick={()=>add(key)}>{key}</button>)}</div>
      <div className="bar-melody-actions"><button type="button" disabled={wrong} onClick={()=>done(false)}>完成</button>
        {next!==null?<button type="button" aria-label={many?'存好簡譜，到下一句':'存好簡譜，到下一小節'} disabled={wrong} onClick={()=>done(true)}>{many?'下一句 →':'下一節 →'}</button>:null}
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
  if(open)return <MelodyEditor flow={flow} all={flow.bars.slice(0,PHRASE_BARS).map(b=>{const row=barNoteFor(notes.score,b.number);
      return {number:b.number,label:b.label,saved:row?.notation??'',lyric:row?.lyric??'',beats:barBeatCount(notes.score,b.position)||4,beatTimes:beatTimesOf(notes.score,b.position),start:b.position.start,end:b.position.end};})}
    onSave={changes=>changeScore(changes.reduce((score,c)=>setBarNote(score,c.bar,'notation',c.text),notes.score))} onClose={()=>setOpen(false)}/>;
  if(!saved)return <button type="button" className="bar-melody bar-melody-empty" aria-label={`填寫 ${label} 簡譜`} disabled={flow.covered} onClick={start}>＋簡譜</button>;
  const shown=parseJianpuBar(saved,beats),total=Math.max(beats,shown.total);
  // PBI-08c: the bar's lyric sits under its notes, one syllable per sung note.
  const lyric=line?.lyric?.trim()&&!shown.error?alignLyric(line.lyric,shown.notes):null;
  return <>
    <button type="button" className="bar-melody" aria-label={`編輯 ${label} 簡譜：${saved}`} disabled={flow.covered} onClick={start}>
      {shown.error?<span className="jianpu-raw">{saved}</span>:shown.notes.map((n,i)=><Note key={i} note={n} total={total} mark={!!n.tupletMark} lyric={lyric?lyric.syllables[i]:undefined}/>)}
    </button>
    {lyric&&(lyric.extra||lyric.missing)?<p className="bar-lyric-fit" role="note" aria-label={`${label} 歌詞對齊`}>{lyric.extra?`歌詞比音符多 ${lyric.extra} 字：一字一音，拖長音在歌詞打 -`:`還有 ${lyric.missing} 個音沒有歌詞；拖長音可在歌詞打 -`}</p>:null}
  </>;
}
