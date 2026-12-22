import {useState} from 'react';
import {useSongNotes} from './SongNotes';
import {barBeatCount} from './barLyrics';
import {isComposing} from './BarLyric';
import {barNoteFor, setBarNote} from './barNotes';
import {beatsLabel, normalizeJianpu, parseJianpuBar, type JianpuNote} from './jianpu';
import {alignLyric} from './jianpuLyrics';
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

/** Jianpu for one bar: Enter or 完成 keeps (only when it fits), Esc or 取消 leaves it as it was, empty removes. */
export function BarMelody({bar,label,onEdit}:{bar:NotePosition;label:string;onEdit?:()=>void}){
  const notes=useSongNotes(),[draft,setDraft]=useState<string|null>(null);
  if(!notes||!notes.changeScore||typeof bar.number!=='number')return null;
  const number=bar.number,changeScore=notes.changeScore;
  const line=barNoteFor(notes.score,number),saved=line?.notation??'',beats=barBeatCount(notes.score,bar)||4;
  if(draft===null){
    if(!saved)return <button type="button" className="bar-melody bar-melody-empty" aria-label={`填寫 ${label} 簡譜`} onClick={()=>{onEdit?.();setDraft('');}}>＋簡譜</button>;
    const shown=parseJianpuBar(saved,beats),total=Math.max(beats,shown.total);
    // PBI-08c: the bar's lyric sits under its notes, one syllable per sung note.
    const lyric=line?.lyric?.trim()&&!shown.error?alignLyric(line.lyric,shown.notes):null;
    let run=0;const marks=shown.notes.map(n=>{run=n.tuplet?run+1:0;return !!n.tuplet&&run%3===2;});
    return <>
      <button type="button" className="bar-melody" aria-label={`編輯 ${label} 簡譜：${saved}`} onClick={()=>{onEdit?.();setDraft(saved);}}>
        {shown.error?<span className="jianpu-raw">{saved}</span>:shown.notes.map((n,i)=><Note key={i} note={n} total={total} mark={marks[i]} lyric={lyric?lyric.syllables[i]:undefined}/>)}
      </button>
      {lyric&&(lyric.extra||lyric.missing)?<p className="bar-lyric-fit" role="note" aria-label={`${label} 歌詞對齊`}>{lyric.extra?`歌詞比音符多 ${lyric.extra} 字：一字一音，拖長音在歌詞打 -`:`還有 ${lyric.missing} 個音沒有歌詞；拖長音可在歌詞打 -`}</p>:null}
    </>;
  }
  const parsed=parseJianpuBar(draft,beats);
  const done=()=>{if(parsed.error)return;if(saveText(draft)!==saved)changeScore(setBarNote(notes.score,number,'notation',saveText(draft)));setDraft(null);};
  const add=(key:string)=>setDraft(text=>{const t=(text??'').trimEnd();return ATTACH.has(key)&&t?t+key:(t?t+' ':'')+key;});
  const saveText=(text:string)=>normalizeJianpu(text).trim();
  return <div className="bar-melody-editor">
    <input aria-label={`${label} 簡譜`} autoFocus value={draft} maxLength={500} inputMode="text" autoCapitalize="off" autoCorrect="off" spellCheck={false}
      placeholder="例：5 6 1' -" onChange={e=>setDraft(normalizeJianpu(e.target.value))}
      onKeyDown={e=>{if(isComposing(e))return;if(e.key==='Enter'){e.preventDefault();done();}else if(e.key==='Escape'){e.preventDefault();setDraft(null);}}}/>
    <div className="bar-melody-keys">{KEYS.map(([key,name])=><button key={key} type="button" aria-label={`加入 ${key}（${name}）`} onMouseDown={e=>e.preventDefault()} onClick={()=>add(key)}>{key}</button>)}</div>
    {parsed.error?<p role="alert">{parsed.error}</p>:<p aria-label={`${label} 拍數`}>已填 {beatsLabel(parsed.total)}／{beats} 拍</p>}
    <div className="bar-melody-actions"><button type="button" disabled={!!parsed.error} onClick={done}>完成</button><button type="button" onClick={()=>setDraft(null)}>取消</button></div>
  </div>;
}
