import type {SongScore} from './types';
import type {NotePosition} from './songNoteTimeline';
import {newLine, type WorksheetDocument, type WorksheetLine} from './worksheetDocument';

const EPS=1e-6;
/** A bar lyric is a worksheet line anchored to exactly this bar of this grid. */
export const isBarLine=(line:WorksheetLine,bar:NotePosition)=>!!line.anchor&&line.anchor.kind===bar.kind&&line.anchor.grid_id===bar.grid_id
  &&Math.abs(line.anchor.time-bar.start)<EPS&&line.anchor.end!==null&&Math.abs(line.anchor.end-bar.end)<EPS;
export const barLyricFor=(doc:WorksheetDocument,bar:NotePosition)=>doc.lines.find(line=>isBarLine(line,bar));

/** Pure: set, change or clear one field of a bar's line; the line goes when both fields are empty. */
function setBarField(doc:WorksheetDocument,score:SongScore,bar:NotePosition,field:'lyric'|'notation',text:string):WorksheetDocument{
  const value=field==='lyric'?text.trim():text.trim().replace(/\s+/g,' '),existing=barLyricFor(doc,bar);
  if(existing){
    const next={...existing,[field]:value};
    if(!next.lyric.trim()&&!next.notation.trim())return {...doc,lines:doc.lines.filter(l=>l.id!==existing.id)};
    return {...doc,lines:doc.lines.map(l=>l.id===existing.id?next:l)};
  }
  if(!value)return doc;
  const line:WorksheetLine={...newLine(),[field]:value,anchor:{time:bar.start,end:bar.end,source_start_seconds:score.song.source_start_seconds??0,
    duration_seconds:score.song.duration_seconds,kind:bar.kind,grid_id:bar.grid_id}};
  const at=doc.lines.findIndex(l=>!!l.anchor&&l.anchor.time>bar.start);
  return {...doc,lines:at<0?[...doc.lines,line]:[...doc.lines.slice(0,at),line,...doc.lines.slice(at)]};
}
export const setBarLyric=(doc:WorksheetDocument,score:SongScore,bar:NotePosition,text:string)=>setBarField(doc,score,bar,'lyric',text);
export const setBarNotation=(doc:WorksheetDocument,score:SongScore,bar:NotePosition,text:string)=>setBarField(doc,score,bar,'notation',text);
/** Beats of the grid inside this bar (a pickup bar holds fewer). */
export const barBeatCount=(score:SongScore,bar:NotePosition)=>score.beats.filter(b=>b.time>=bar.start-EPS&&b.time<bar.end-EPS).length;
