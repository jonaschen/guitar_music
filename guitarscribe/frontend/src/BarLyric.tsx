import {useEffect, useRef, useState, type KeyboardEvent, type ReactNode} from 'react';
import {useSongNotes} from './SongNotes';
import {barNoteFor, setBarNote} from './barNotes';
import {barBeatCount} from './barLyrics';
import {parseJianpuBar} from './jianpu';
import {shiftHeld} from './heldShift';
import {confirmLyric, lyricChecks, moveSyllable} from './lyricFill';
import type {NotePosition} from './songNoteTimeline';

/** While Chinese input is being confirmed, Enter belongs to the keyboard, not to us (Safari reports only keyCode 229). */
export const isComposing=(e:KeyboardEvent)=>e.nativeEvent.isComposing||e.keyCode===229;

/** Which bar's lyric is open, shared by the sheet so one bar can hand over to the next. */
export type LyricFlow={bar:number|null;open:(bar:number)=>void;close:()=>void;/** Go on to a bar after keeping this one. */advance:(bar:number)=>void;
  next:number|null;previous:number|null;/** Hear the original for this bar only. */replay?:()=>void;/** The same with two beats either side and a tick on this bar's barlines. */around?:()=>void};

/** Hear where words start: a one-bar replay cuts a word that is sung across the barline. */
export function AroundButton({label,play,onUse}:{label:string;play?:()=>void;onUse:()=>void}){
  return <button type="button" aria-label={`連前後聽 ${label}`} title="多播前後各兩拍，並在這小節的開頭和結尾各「叮」一聲" disabled={!play} onMouseDown={e=>e.preventDefault()} onClick={()=>{onUse();play?.();}}>連前後聽</button>;
}
export const BarlineHint=({melody,phrase}:{melody?:boolean;phrase?:boolean})=><p className="barline-hint">{phrase?'每一聲「叮」都是小節線（|）；從前一節拖過來的音，| 後面寫 - 接著唱。':melody?'兩聲「叮」之間開始唱的音，寫在這一節；從前一節拖過來的，開頭寫 - 接著唱。'
  :'兩聲「叮」之間開始唱的字，填在這一節；從前一節拖過來的尾音不用再填。'}</p>;

function LyricEditor({label,saved,check,flow,onSave,onMove}:{label:string;saved:string;/** The line starting here was split by estimate, not checked yet. */check:boolean;flow:LyricFlow;onSave:(text:string,confirmed:boolean)=>void;
  /** Hand the first (-1) or last (1) syllable to the bar beside it; returns what is left here. */onMove:(text:string,way:-1|1)=>string|null}){
  const [draft,setDraft]=useState(saved),[hint,setHint]=useState(false),wrapper=useRef<HTMLDivElement>(null);
  // Closing removes the input; a blur fired by that removal must not save again (or save a cancelled text).
  const live=useRef(true);
  const save=(confirmed=false)=>{if(draft.trim()!==saved||confirmed&&check)onSave(draft,confirmed);};
  const leave=(then:()=>void,keep=true)=>{if(!live.current)return;live.current=false;if(keep)save(true);then();};
  const move=(way:-1|1)=>{const left=onMove(draft,way);if(left!==null)setDraft(left);};
  const close=flow.close,next=flow.next;
  // Leaving by pointer: save now, but fold the row only after that click has landed, or the page would move under it.
  const folding=useRef<(()=>void)|null>(null);
  const cancelFold=()=>{folding.current?.();folding.current=null;};
  const foldSoon=()=>{cancelFold();const later=()=>window.setTimeout(()=>leave(close,false),0);
    const timer=window.setTimeout(()=>leave(close,false),400);window.addEventListener('click',later,{once:true});
    folding.current=()=>{window.clearTimeout(timer);window.removeEventListener('click',later);};};
  useEffect(()=>cancelFold,[]);
  const goOn=()=>leave(next===null?close:()=>flow.advance(next));
  const hold=(e:{preventDefault():void})=>e.preventDefault(); // Keep typing focus (and the phone keyboard) when a button is tapped.
  return <div className="bar-lyric-editor" ref={wrapper} onBlur={e=>{if(!wrapper.current?.contains(e.relatedTarget)){if(live.current){save();foldSoon();}}}} onFocus={cancelFold}
    onKeyDown={e=>{if(e.key==='Escape'&&!isComposing(e)){e.preventDefault();leave(close,false);}}}>
    <input className="bar-lyric-input" aria-label={`${label} 歌詞`} autoFocus value={draft} maxLength={2000} placeholder="一字一音；拖長音打 -" enterKeyHint={next===null?'done':'next'}
      onChange={e=>setDraft(e.target.value)}
      onKeyDown={e=>{if(e.key!=='Enter'||isComposing(e))return;e.preventDefault();if(shiftHeld(e))flow.replay?.();else goOn();}}/>
    <div className="bar-lyric-actions">
      <button type="button" aria-label={`重聽 ${label}`} title="重聽這小節的原曲（Shift＋Enter）" disabled={!flow.replay} onMouseDown={hold} onClick={()=>flow.replay?.()}>▶ 重聽</button>
      <AroundButton label={label} play={flow.around} onUse={()=>setHint(true)}/>
      {next!==null?<button type="button" aria-label="存好，到下一小節" title="存好，到下一小節（Enter）" onMouseDown={hold} onClick={goOn}>下一節 →</button>:null}
    </div>
    {hint?<BarlineHint/>:null}
    {draft.trim()&&(flow.previous!==null||next!==null)?<div className="bar-lyric-actions">
      {flow.previous!==null?<button type="button" aria-label="第一字移到前一小節" onMouseDown={hold} onClick={()=>move(-1)}>← 首字</button>:null}
      {next!==null?<button type="button" aria-label="最後一字移到下一小節" onMouseDown={hold} onClick={()=>move(1)}>末字 →</button>:null}
    </div>:null}
    {check?<p className="barline-hint">從這裡開始的這一句是估的；聽過整句沒問題就按 Enter。</p>:null}
  </div>;
}

/** Lyric capture inside one bar: Enter keeps and goes on, Esc cancels, empty removes. Saved in the working score by bar number. */
export function BarLyric({bar,label,onEdit,flow}:{bar:NotePosition;label:string;onEdit?:()=>void;flow:LyricFlow}){
  const notes=useSongNotes();
  if(!notes||!notes.changeScore||typeof bar.number!=='number')return null;
  const number=bar.number,changeScore=notes.changeScore,line=barNoteFor(notes.score,number),check=!!line?.lyric&&lyricChecks(notes.score).has(number);
  const start=()=>{onEdit?.();flow.open(number);};
  if(flow.bar===number)return <LyricEditor label={label} saved={line?.lyric??''} check={check} flow={flow}
    onSave={(text,confirmed)=>{const next=setBarNote(notes.score,number,'lyric',text);changeScore(confirmed?confirmLyric(next,number):next);}}
    onMove={(text,way)=>{const to=way<0?flow.previous:flow.next;if(to===null)return null;const next=moveSyllable(setBarNote(notes.score,number,'lyric',text),number,to);return changeScore(next)?barNoteFor(next,number)?.lyric??'':null;}}/>;
  // PBI-08c: with readable jianpu the lyric is shown under the notes, so this only opens the editor.
  const fitted=!!line?.notation&&(()=>{const p=parseJianpuBar(line.notation,barBeatCount(notes.score,bar)||4);return !p.error&&p.notes.length>0;})();
  return line?.lyric
    ?<button type="button" className={`bar-lyric${fitted?' bar-lyric-fitted':''}`} aria-label={`編輯 ${label} 歌詞：${line.lyric}${check?'（待確認）':''}`} onClick={start}>{fitted?'✎ 歌詞':line.lyric}{check?' ？':''}</button>
    :<button type="button" className="bar-lyric bar-lyric-empty" aria-label={`填寫 ${label} 歌詞`} onClick={start}>＋歌詞</button>;
}

/** One bar's own worksheet line: jianpu above, lyric below; the wrapper carries the line id like a located note. */
export function BarLine({bar,label,onEdit,melody,flow}:{bar:NotePosition;label:string;onEdit?:()=>void;melody:ReactNode;flow:LyricFlow}){
  const notes=useSongNotes();if(!notes)return null;
  const line=typeof bar.number==='number'?barNoteFor(notes.score,bar.number):undefined;
  return <div className="bar-line" data-bar-note={line?String(line.bar):undefined} data-note-id={line?.from_line}>{melody}<BarLyric bar={bar} label={label} onEdit={onEdit} flow={flow}/></div>;
}
