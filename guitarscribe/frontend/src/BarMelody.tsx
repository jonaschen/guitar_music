import {useState} from 'react';
import {useSongNotes} from './SongNotes';
import {barBeatCount} from './barLyrics';
import {barNoteFor, setBarNote} from './barNotes';
import {beatsLabel, parseJianpuBar, type JianpuNote} from './jianpu';
import type {NotePosition} from './songNoteTimeline';

const KEYS:[string,string][]=[['-','延長一拍'],['_','半拍'],['.','附點'],["'",'高八度'],[',','低八度'],['#','升'],['b','降'],['0','休止']];
const ATTACH=new Set(['_','.',"'",',']);

function Note({note,total}:{note:JianpuNote;total:number}){
  const dots=Math.abs(note.octave),under=note.beats<1?(note.beats<=.375?2:1):0;
  return <span className="jianpu-note" data-beats={String(note.beats)} style={{flex:`0 0 ${note.beats/total*100}%`}}>
    <span className="jianpu-dots" aria-hidden>{note.octave>0?'•'.repeat(dots):'\u00a0'}</span>
    <span className="jianpu-line"><span className={`jianpu-digit jianpu-under-${under}`}>{note.accidental==='b'?'♭':note.accidental}{note.degree}{note.beats%1&&note.beats>1?'.':''}</span>
    {note.beats>=2?<span className="jianpu-dash">{' –'.repeat(Math.floor(note.beats)-1)}</span>:null}</span>
    <span className="jianpu-dots" aria-hidden>{note.octave<0?'•'.repeat(dots):'\u00a0'}</span>
  </span>;
}

/** Jianpu for one bar: Enter or 完成 keeps (only when it fits), Esc or 取消 leaves it as it was, empty removes. */
export function BarMelody({bar,label,onEdit}:{bar:NotePosition;label:string;onEdit?:()=>void}){
  const notes=useSongNotes(),[draft,setDraft]=useState<string|null>(null);
  if(!notes||!notes.changeScore||typeof bar.number!=='number')return null;
  const number=bar.number,changeScore=notes.changeScore;
  const line=barNoteFor(notes.score,number),saved=line?.notation??'',beats=barBeatCount(notes.score,bar)||4;
  if(draft===null){
    if(!saved)return <button type="button" className="bar-melody bar-melody-empty" aria-label={`填寫 ${label} 簡譜`} onClick={()=>{onEdit?.();setDraft('');}}>＋簡譜</button>;
    const shown=parseJianpuBar(saved,beats),total=Math.max(beats,shown.total);
    return <button type="button" className="bar-melody" aria-label={`編輯 ${label} 簡譜：${saved}`} onClick={()=>{onEdit?.();setDraft(saved);}}>
      {shown.error?<span className="jianpu-raw">{saved}</span>:shown.notes.map((n,i)=><Note key={i} note={n} total={total}/>)}
    </button>;
  }
  const parsed=parseJianpuBar(draft,beats);
  const done=()=>{if(parsed.error)return;if(draft.trim().replace(/\s+/g,' ')!==saved)changeScore(setBarNote(notes.score,number,'notation',draft));setDraft(null);};
  const add=(key:string)=>setDraft(text=>{const t=(text??'').trimEnd();return ATTACH.has(key)&&t?t+key:(t?t+' ':'')+key;});
  return <div className="bar-melody-editor">
    <input aria-label={`${label} 簡譜`} autoFocus value={draft} maxLength={500} inputMode="text" autoCapitalize="off" autoCorrect="off" spellCheck={false}
      placeholder="例：5 6 1' -" onChange={e=>setDraft(e.target.value)}
      onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();done();}else if(e.key==='Escape'){e.preventDefault();setDraft(null);}}}/>
    <div className="bar-melody-keys">{KEYS.map(([key,name])=><button key={key} type="button" aria-label={`加入 ${key}（${name}）`} onMouseDown={e=>e.preventDefault()} onClick={()=>add(key)}>{key}</button>)}</div>
    {parsed.error?<p role="alert">{parsed.error}</p>:<p aria-label={`${label} 拍數`}>已填 {beatsLabel(parsed.total)}／{beats} 拍</p>}
    <div className="bar-melody-actions"><button type="button" disabled={!!parsed.error} onClick={done}>完成</button><button type="button" onClick={()=>setDraft(null)}>取消</button></div>
  </div>;
}
