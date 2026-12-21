import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';
import type {SongScore} from './types';
import {useWorksheet} from './worksheetState';
import {sourceJobId} from './scoreVersion';
import {anchorMatchesSource,anchorStatus,fullNotePositions,notesInRange,readingBars,type NotePosition} from './songNoteTimeline';
import {migrateBarNotes,movedLineIds} from './barNotes';
import {sectionsFromStructure} from './scoreSections';
import {hideOpening} from './songOpening';
import {rootsFromPractice} from './scoreRoots';
import {parseRootDocument,type RootSnapshot} from './rootPracticeDocument';
import type {StructureSnapshot} from './songStructureDocument';
import {isBarLine} from './barLyrics';
type Notes={job:string;api:string;score:SongScore;sheet:ReturnType<typeof useWorksheet>;selected:string|null;editRequest:number;scrollToEditor:boolean;marking:boolean;setMarking:(value:boolean)=>void;select:(id:string|null,scroll?:boolean)=>void;
  /** The saved song structure, when it matches this recording (PBI-10d). */structure:StructureSnapshot|null;
  /** Write bar lyrics/jianpu into the working score (one undo step). */changeScore?:(next:SongScore)=>boolean};
const Context=createContext<Notes|null>(null);
function SourceNotes({job,score,children,onScoreChange,onScoreMigrate}:{job:string;score:SongScore;children:ReactNode}&ScoreWrites){
  const api='/backend',sheet=useWorksheet(job,api),[request,setRequest]=useState<{id:string|null;nonce:number;scroll:boolean}>({id:null,nonce:0,scroll:true});
  const [marking,setMarking]=useState(false);
  const select=(id:string|null,scroll=true)=>setRequest(previous=>({id,nonce:previous.nonce+1,scroll}));
  // PBI-09a: bar lines written in song notes move into the working score once; song notes stay as a backup.
  useEffect(()=>{
    if(!sheet.loaded||!onScoreMigrate)return;
    const moved=migrateBarNotes(score,sheet.document,fullNotePositions(score,readingBars(score)));
    if(moved)onScoreMigrate(score,moved);
  },[sheet.loaded,sheet.document,score]);
  // PBI-09b: saved song sections are copied into the working score by bar number; the structure data stays as it is.
  const [structure,setStructure]=useState<StructureSnapshot|null>(null);
  useEffect(()=>{
    if(!onScoreMigrate)return;
    const controller=new AbortController();
    void fetch(`${api}/api/v1/jobs/${encodeURIComponent(job)}/song-structure`,{signal:controller.signal}).then(r=>r.ok?r.json():null).then(s=>{if(s&&s.job_id===job)setStructure(s);}).catch(()=>{/* Sections stay as they are. */});
    return()=>controller.abort();
  },[api,job]);
  useEffect(()=>{
    if(!onScoreMigrate||!structure?.document||structure.source_matches===false)return;
    const next=sectionsFromStructure(score,structure.document,structure.version);
    if(next)onScoreMigrate(score,next);
  },[structure,score]);
  // PBI-10d: a confirmed "開頭" section is skipped on the chord sheet once; the player's own start (or "show all") wins.
  useEffect(()=>{
    if(!onScoreMigrate||!structure)return;
    const next=hideOpening(score,structure);
    if(next)onScoreMigrate(score,next);
  },[structure,score]);
  // PBI-09c: root decisions are copied into the working score in seconds; the root practice data stays as it is.
  const [rootSnapshot,setRootSnapshot]=useState<RootSnapshot|null>(null);
  useEffect(()=>{
    if(!onScoreMigrate)return;
    const controller=new AbortController();
    void fetch(`${api}/api/v1/jobs/${encodeURIComponent(job)}/root-practice`,{signal:controller.signal}).then(r=>r.ok?r.json():null).then(s=>{if(s&&s.job_id===job&&s.document)setRootSnapshot(s);}).catch(()=>{/* Roots stay as they are. */});
    return()=>controller.abort();
  },[api,job]);
  useEffect(()=>{
    if(!onScoreMigrate||!rootSnapshot)return;
    let doc;try{doc=parseRootDocument(JSON.stringify(rootSnapshot.document));}catch{return;}
    const next=rootsFromPractice(score,doc,rootSnapshot.version);
    if(next)onScoreMigrate(score,next);
  },[rootSnapshot,score]);
  const changeScore=onScoreChange?(next:SongScore)=>onScoreChange(score,next):undefined;
  return <Context.Provider value={{job,api,score,sheet,selected:request.id,editRequest:request.nonce,scrollToEditor:request.scroll,marking,setMarking,select,changeScore,structure:structure?.source_matches===false?null:structure}}>{children}</Context.Provider>;
}
export type ScoreWrites={onScoreChange?:(base:SongScore,next:SongScore)=>boolean;onScoreMigrate?:(base:SongScore,next:SongScore)=>boolean};
export function SongNotesProvider({score,children,onScoreChange,onScoreMigrate}:{score:SongScore;children:ReactNode}&ScoreWrites){
  const job=sourceJobId(score);
  return job?<SourceNotes key={job} job={job} score={score} onScoreChange={onScoreChange} onScoreMigrate={onScoreMigrate}>{children}</SourceNotes>:<>{children}</>;
}
export const useSongNotes=()=>useContext(Context);
/** Each inline occurrence points to the same persisted row; continuation is not another copy. */
export function LocatedSongNotes({start,end,positions,onSeek,disabled,onEdit,exclude}:{start:number;end:number;positions:NotePosition[];onSeek:(time:number)=>void;disabled:boolean;onEdit?:()=>void;exclude?:NotePosition}){
  const notes=useSongNotes();if(!notes)return null;
  // A line anchored to exactly this bar is shown by the bar's own jianpu and lyric fields.
  const moved=movedLineIds(notes.score),rows=notesInRange(notes.sheet.document.lines,notes.score,start,end).filter(r=>!moved.has(r.id)&&!(exclude&&isBarLine(r,exclude)));
  if(!rows.length)return null;
  return <div className="located-song-notes" aria-label={`歌詞與簡譜 ${start.toFixed(2)}–${end.toFixed(2)} 秒`}>
    {rows.map(row=>{
      const a=row.anchor!,continued=a.time<start,status=anchorStatus(a,notes.score,positions),number=notes.sheet.document.lines.findIndex(r=>r.id===row.id)+1;
      return <div key={row.id} className="located-song-note" data-note-id={row.id} data-note-time={a.time}>
        <button type="button" className="note-text" aria-label={`編輯第${number}組歌詞與簡譜`} onClick={()=>{onEdit?.();notes.select(row.id);}}>
          {continued?<span>↳ 第{number}組延續</span>:<><span className="located-lyric">{row.lyric||'（待填歌詞）'}</span><span className="located-notation">{row.notation||'（待填簡譜）'}</span></>}
          <small>{a.time.toFixed(2)}{a.end!==null?`–${a.end.toFixed(2)}`:''} 秒{status?' · 位置待確認':a.kind==='local'?' · 小節草稿待確認':''}</small>
        </button>
        <button type="button" disabled={disabled||!anchorMatchesSource(a,notes.score)} aria-label={`從第${number}組位置播放`} onClick={()=>onSeek(a.time)}>從此播放</button>
      </div>;
    })}
  </div>;
}
