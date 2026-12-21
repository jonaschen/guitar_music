import {useRef, useState, type ReactNode} from 'react';
import {useSongNotes} from './SongNotes';
import {barNoteFor, setBarNote} from './barNotes';
import {barBeatCount} from './barLyrics';
import {parseJianpuBar} from './jianpu';
import type {NotePosition} from './songNoteTimeline';

/** Quick lyric capture inside one bar: Enter keeps, Esc cancels, empty removes. Saved in the working score by bar number. */
export function BarLyric({bar,label,onEdit}:{bar:NotePosition;label:string;onEdit?:()=>void}){
  const notes=useSongNotes(),[draft,setDraft]=useState<string|null>(null);
  // Esc removes the input; a blur fired by that removal must not save the cancelled text.
  const open=useRef(false);
  if(!notes||!notes.changeScore||typeof bar.number!=='number')return null;
  const number=bar.number,changeScore=notes.changeScore,line=barNoteFor(notes.score,number);
  const start=(text:string)=>{onEdit?.();open.current=true;setDraft(text);};
  const commit=()=>{if(open.current&&draft!==null&&draft.trim()!==(line?.lyric??''))changeScore(setBarNote(notes.score,number,'lyric',draft));open.current=false;setDraft(null);};
  const cancel=()=>{open.current=false;setDraft(null);};
  if(draft!==null)return <input className="bar-lyric-input" aria-label={`${label} 歌詞`} autoFocus value={draft} maxLength={2000} placeholder="一字一音；拖長音打 -"
    onChange={e=>setDraft(e.target.value)} onBlur={commit}
    onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();commit();}else if(e.key==='Escape'){e.preventDefault();cancel();}}}/>;
  // PBI-08c: with readable jianpu the lyric is shown under the notes, so this only opens the editor.
  const fitted=!!line?.notation&&(()=>{const p=parseJianpuBar(line.notation,barBeatCount(notes.score,bar)||4);return !p.error&&p.notes.length>0;})();
  return line?.lyric
    ?<button type="button" className={`bar-lyric${fitted?' bar-lyric-fitted':''}`} aria-label={`編輯 ${label} 歌詞：${line.lyric}`} onClick={()=>start(line.lyric)}>{fitted?'✎ 歌詞':line.lyric}</button>
    :<button type="button" className="bar-lyric bar-lyric-empty" aria-label={`填寫 ${label} 歌詞`} onClick={()=>start('')}>＋歌詞</button>;
}

/** One bar's own worksheet line: jianpu above, lyric below; the wrapper carries the line id like a located note. */
export function BarLine({bar,label,onEdit,melody}:{bar:NotePosition;label:string;onEdit?:()=>void;melody:ReactNode}){
  const notes=useSongNotes();if(!notes)return null;
  const line=typeof bar.number==='number'?barNoteFor(notes.score,bar.number):undefined;
  return <div className="bar-line" data-bar-note={line?String(line.bar):undefined} data-note-id={line?.from_line}>{melody}<BarLyric bar={bar} label={label} onEdit={onEdit}/></div>;
}
