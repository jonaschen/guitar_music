import {useRef, useState, type ReactNode} from 'react';
import {useSongNotes} from './SongNotes';
import {barLyricFor, setBarLyric} from './barLyrics';
import type {NotePosition} from './songNoteTimeline';

/** Quick lyric capture inside one bar: Enter keeps, Esc cancels, empty removes. Saved with the lyric worksheet. */
export function BarLyric({bar,label,onEdit}:{bar:NotePosition;label:string;onEdit?:()=>void}){
  const notes=useSongNotes(),[draft,setDraft]=useState<string|null>(null);
  // Esc removes the input; a blur fired by that removal must not save the cancelled text.
  const open=useRef(false);
  if(!notes)return null;
  const line=barLyricFor(notes.sheet.document,bar);
  const start=(text:string)=>{onEdit?.();open.current=true;setDraft(text);};
  const commit=()=>{if(open.current&&draft!==null)notes.sheet.update(setBarLyric(notes.sheet.document,notes.score,bar,draft));open.current=false;setDraft(null);};
  const cancel=()=>{open.current=false;setDraft(null);};
  if(draft!==null)return <input className="bar-lyric-input" aria-label={`${label} 歌詞`} autoFocus value={draft} maxLength={2000}
    onChange={e=>setDraft(e.target.value)} onBlur={commit}
    onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();commit();}else if(e.key==='Escape'){e.preventDefault();cancel();}}}/>;
  return line?.lyric
    ?<button type="button" className="bar-lyric" aria-label={`編輯 ${label} 歌詞：${line.lyric}`} onClick={()=>start(line.lyric)}>{line.lyric}</button>
    :<button type="button" className="bar-lyric bar-lyric-empty" aria-label={`填寫 ${label} 歌詞`} onClick={()=>start('')}>＋歌詞</button>;
}

/** One bar's own worksheet line: jianpu above, lyric below; the wrapper carries the line id like a located note. */
export function BarLine({bar,label,onEdit,melody}:{bar:NotePosition;label:string;onEdit?:()=>void;melody:ReactNode}){
  const notes=useSongNotes();if(!notes)return null;
  const line=barLyricFor(notes.sheet.document,bar);
  return <div className="bar-line" data-note-id={line?.id}>{melody}<BarLyric bar={bar} label={label} onEdit={onEdit}/></div>;
}
